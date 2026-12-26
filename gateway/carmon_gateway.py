#!/usr/bin/env python3
"""
carMon PC gateway: MQTT (TLS) <-> STM32F746 USB CDC <-> CAN <-> STM32F407.

This is the real car, not the dev-broker simulator. It:

  * opens the F746 USB CDC COM port (VID 0x0483 / PID 0x5740 by default),
  * decodes the 13-byte v2 envelopes the F746 sends for 0x180000..0x180007,
  * publishes complete car/{carId}/state (retained, QoS 1) and
    car/{carId}/telemetry (QoS 0) objects that match carMon/src/lib/schemas.ts,
  * subscribes to car/{carId}/command, encodes the app action into the exact
    command frame from doc/CAN_IDS.md, writes the 13-byte v2 envelope to USB,
  * emits accepted -> done / rejected acknowledgements and enforces
    expiresAt, duplicate ids and the WRITE_EXPECTED window semantics.

The MQTT broker is the carMon dev broker started with `npm run broker:real`
(simulator disabled) or any broker with the same topics. TLS uses the
carmon-dev CA unless --no-tls is given.

Run:
    python gateway/carmon_gateway.py --list
    python gateway/carmon_gateway.py
    python gateway/carmon_gateway.py --port COM7 --mqtt-host 127.0.0.1

Requires: paho-mqtt >= 2.1, pyserial >= 3.5  (gateway/requirements.txt)
"""

from __future__ import annotations

import argparse
import json
import os
import ssl
import sys
import threading
import time
from collections import OrderedDict
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Optional

import serial
from serial.tools import list_ports

try:
    import paho.mqtt.client as mqtt
except ImportError:  # pragma: no cover - gives a clear message instead of a traceback
    print("paho-mqtt is not installed: python -m pip install -r gateway/requirements.txt")
    raise


# ---------------------------------------------------------------------------
# carMon CAN contract (doc/CAN_IDS.md, doc/MQTT_CONTRACT.md)
# ---------------------------------------------------------------------------

ID_ENGINE_LOCK = 0x180000
ID_DOOR_LOCK = 0x180001
ID_WINDOW_CTRL = 0x180002
ID_CLIMATE = 0x180003
ID_LIGHTS = 0x180004
ID_TRUNK = 0x180005
ID_HORN = 0x180006
ID_TELEMETRY = 0x180007

OP_READ = 0
OP_WRITE = 1
OP_WRITE_EXPECTED = 2
OP_CLEAR = 3

DOOR_KEYS = ("frontLeft", "frontRight", "rearLeft", "rearRight")
WINDOW_IDS = {name: index for index, name in enumerate(DOOR_KEYS)}
LIGHT_KEYS = ("headlights", "highBeams", "hazards", "interior")

DOOR_LOCKED = 0x01
DOOR_CLOSED = 0x02

LIGHT_BITS = {
    "headlights": 0x01,
    "highBeams": 0x02,
    "hazards": 0x04,
    "interior": 0x08,
}

# The F746 forwards 13-byte v2 for every extended carMon ID. The legacy demo
# (StdId 0x123) arrives as 11-byte v1; it is logged but not published to MQTT.
USB_V2_LEN = 13
USB_V1_LEN = 11

# Windows can wedge an open CDC handle: the F746 keeps sending (a direct read
# of the same COM port shows frames) while this process receives nothing. When
# frames were flowing and then stop for this long, the reader reopens the port.
# It never fires when the vehicle is simply quiet, because it only triggers
# after at least one frame has been received on the current handle.
USB_STALL_SECONDS = 10.0

ACTION_NAMES = {
    "lock.set",
    "window.set",
    "engine.start",
    "engine.stop",
    "trunk.open",
    "climate.set",
    "lights.set",
    "horn.trigger",
    "telemetry.request",
}

CONFIRM_TIMEOUT_S = 2.5


def now_ms() -> int:
    return int(time.time() * 1000)


def log(message: str) -> None:
    stamp = time.strftime("%H:%M:%S")
    print(f"[{stamp}] {message}", flush=True)


# ---------------------------------------------------------------------------
# USB CDC framing
# ---------------------------------------------------------------------------

@dataclass
class CanFrame:
    can_id: int
    dlc: int
    data: bytes


class FrameParser:
    """Incremental parser for the F746 USB CDC byte stream.

    The F746 sends one 13-byte v2 envelope per extended frame and one 11-byte
    v1 envelope for the legacy StdId 0x123. USB CDC has no message boundaries,
    so a read can contain half a frame or several frames; this class keeps the
    leftover bytes and resynchronises on the known prefixes.
    """

    def __init__(self) -> None:
        self.buffer = bytearray()
        self.resync_bytes = 0

    def feed(self, chunk: bytes) -> list[CanFrame]:
        self.buffer.extend(chunk)
        frames: list[CanFrame] = []

        while True:
            if len(self.buffer) < 3:
                break

            b0, b1, b2 = self.buffer[0], self.buffer[1], self.buffer[2]

            if b0 == 0x00 and b1 == 0x18:
                # v2: 29-bit carMon ID 0x1800xx, always 13 bytes.
                if len(self.buffer) < USB_V2_LEN:
                    break
                raw = bytes(self.buffer[:USB_V2_LEN])
                del self.buffer[:USB_V2_LEN]
                can_id = int.from_bytes(raw[0:4], "big")
                dlc = raw[4]
                if dlc > 8:
                    self.resync_bytes += 1
                    continue
                frames.append(CanFrame(can_id, dlc, raw[5:5 + dlc]))
            elif b0 == 0x01 and b1 == 0x23 and b2 <= 8:
                # v1 legacy: StdId 0x123 only, always 11 bytes.
                if len(self.buffer) < USB_V1_LEN:
                    break
                raw = bytes(self.buffer[:USB_V1_LEN])
                del self.buffer[:USB_V1_LEN]
                frames.append(CanFrame((raw[0] << 8) | raw[1], raw[2], raw[3:3 + raw[2]]))
            else:
                del self.buffer[0]
                self.resync_bytes += 1

        return frames


# ---------------------------------------------------------------------------
# USB CDC serial link
# ---------------------------------------------------------------------------

def find_stm32_cdc_port() -> Optional[str]:
    """Return the F746 CDC ACM port (STM32 VID 0x0483, PID 0x5740)."""
    exact = []
    fallback = []
    for port in list_ports.comports():
        if port.vid == 0x0483 and port.pid == 0x5740:
            exact.append(port.device)
        elif "USB Serial Device" in (port.description or "") or "STM32" in (port.description or ""):
            fallback.append(port.device)

    if len(exact) == 1:
        return exact[0]
    if len(exact) > 1:
        log(f"multiple STM32 CDC ports found: {', '.join(exact)} — use --port")
        return None
    if len(fallback) == 1:
        return fallback[0]
    return None


class SerialLink(threading.Thread):
    def __init__(
        self,
        port: Optional[str],
        on_frame: Callable[[CanFrame], None],
        on_status: Callable[[bool, str], None],
    ) -> None:
        super().__init__(name="usb-cdc", daemon=True)
        self.requested_port = port
        self.port = port
        self.on_frame = on_frame
        self.on_status = on_status
        self.stop_event = threading.Event()
        self.write_lock = threading.Lock()
        self.serial: Optional[serial.Serial] = None
        self.parser = FrameParser()
        self._last_status: Optional[tuple[bool, str]] = None
        self._last_rx = 0.0      # monotonic time of the last byte received
        self._ever_rx = False    # a frame has arrived on the current handle

    # -- lifecycle ---------------------------------------------------------
    def stop(self) -> None:
        self.stop_event.set()
        self._close()

    def _close(self) -> None:
        with self.write_lock:
            if self.serial is not None:
                try:
                    self.serial.close()
                except Exception:
                    pass
                self.serial = None

    def _open(self) -> None:
        # If the user pinned a port, keep it. Otherwise re-detect on every
        # reconnect: Windows can assign a different COMx after a replug.
        port = self.requested_port or find_stm32_cdc_port()
        if not port:
            raise RuntimeError(
                "no STM32 CDC port found (VID 0483 PID 5740); plug the F746 OTG "
                "micro-USB cable into the PC or pass --port COMx"
            )

        # 115200 is only the CDC line-coding value; USB CDC ignores the real
        # baud rate. timeout makes read() return so the thread can stop.
        try:
            self.serial = serial.Serial(port, 115200, timeout=0.05, write_timeout=1.0)
        except OSError:
            # A pinned --port COMx stops existing after a reflash/replug and
            # Windows may hand the F746 a new number. Look the device up by
            # VID/PID before giving up, instead of retrying a dead name forever.
            detected = find_stm32_cdc_port() if self.requested_port else None
            if not detected or detected == port:
                raise
            log(f"USB CDC {port} is gone, using detected {detected}")
            port = detected
            self.serial = serial.Serial(port, 115200, timeout=0.05, write_timeout=1.0)
        try:
            self.serial.dtr = True
        except Exception:
            pass
        self.port = port
        self.parser = FrameParser()
        self._last_rx = time.monotonic()
        self._ever_rx = False
        self._report_status(True, port)

    def _report_status(self, ok: bool, detail: str) -> None:
        status = (ok, detail)
        if status == self._last_status:
            return
        self._last_status = status
        self.on_status(ok, detail)

    def run(self) -> None:
        while not self.stop_event.is_set():
            try:
                self._open()
                self._read_loop()
            except Exception as exc:
                if not self.stop_event.is_set():
                    self._report_status(False, str(exc))
            finally:
                self._close()

            if not self.stop_event.is_set():
                self.stop_event.wait(2.0)

    def _read_loop(self) -> None:
        while not self.stop_event.is_set():
            if self.serial is None:
                return
            chunk = self.serial.read(256)
            if chunk:
                self._ever_rx = True
                self._last_rx = time.monotonic()
                for frame in self.parser.feed(chunk):
                    self.on_frame(frame)
                continue

            # Nothing read. Only treat silence as a fault once this handle has
            # proved it can receive: then a wedged CDC read is the likely cause
            # and run() reopens the port.
            if self._ever_rx and (time.monotonic() - self._last_rx) > USB_STALL_SECONDS:
                log(
                    f"USB CDC read stalled for {int(time.monotonic() - self._last_rx)} s "
                    f"on {self.port} — reopening the port"
                )
                return

    # -- transmit ----------------------------------------------------------
    def send_v2(self, can_id: int, data: list[int]) -> bool:
        if len(data) > 8:
            raise ValueError("CAN payload is longer than 8 bytes")
        payload = (
            bytes(
                [
                    (can_id >> 24) & 0xFF,
                    (can_id >> 16) & 0xFF,
                    (can_id >> 8) & 0xFF,
                    can_id & 0xFF,
                    len(data),
                ]
            )
            + bytes(data)
            + bytes(8 - len(data))
        )
        assert len(payload) == USB_V2_LEN

        with self.write_lock:
            if self.serial is None or not self.serial.is_open:
                return False
            try:
                self.serial.write(payload)
                self.serial.flush()
            except Exception as exc:
                log(f"USB CDC write failed: {exc}")
                return False

        log(f"USB TX 0x{can_id:06X} dlc={len(data)} {' '.join(f'{b:02X}' for b in payload)}")
        return True


# ---------------------------------------------------------------------------
# Pending command
# ---------------------------------------------------------------------------

@dataclass
class PendingCommand:
    command_id: str
    action: str
    deadline: float
    confirm: Callable[["Gateway"], bool]


# ---------------------------------------------------------------------------
# Gateway
# ---------------------------------------------------------------------------

class Gateway:
    def __init__(self, args: argparse.Namespace) -> None:
        self.args = args
        self.car_id = args.car_id
        self.topic_base = f"car/{self.car_id}"
        self.topic_state = f"{self.topic_base}/state"
        self.topic_telemetry = f"{self.topic_base}/telemetry"
        self.topic_availability = f"{self.topic_base}/availability"
        self.topic_command = f"{self.topic_base}/command"
        self.topic_ack = f"{self.topic_base}/command/ack"

        self.lock = threading.RLock()
        self.pending_lock = threading.Lock()
        self.pending: dict[str, PendingCommand] = {}
        self.seen_ids: "OrderedDict[str, float]" = OrderedDict()
        self.seen_state_ids: set[int] = set()
        self.last_telemetry_ts = 0   # ts of last telemetry publish (RTR confirm)

        self.engine_on = 0
        self.lock_mech = 1

        # A complete, schema-valid state. Values the 3-byte telemetry cannot
        # carry are null; doors/windows are filled from the F407's state frames.
        self.state: dict = {
            "carId": self.car_id,
            "ts": now_ms(),
            "engineRunning": False,
            "doors": {
                "frontLeft": {"locked": True, "closed": True, "windowPosition": None},
                "frontRight": {"locked": True, "closed": True, "windowPosition": None},
                "rearLeft": {"locked": True, "closed": True, "windowPosition": None},
                "rearRight": {"locked": True, "closed": True, "windowPosition": None},
                "trunk": {"locked": True, "closed": True},
                "hood": {"locked": True, "closed": True},
            },
            "climate": None,
            "lights": None,
        }

        self.serial_ok = False
        self.serial = SerialLink(args.port, self.on_can_frame, self.on_serial_status)
        self.mqtt = self._make_mqtt_client()
        self.stop_event = threading.Event()
        self.timeout_thread = threading.Thread(
            target=self._timeout_loop, name="ack-timeouts", daemon=True
        )

    # -- MQTT setup --------------------------------------------------------
    def _make_mqtt_client(self) -> mqtt.Client:
        self.client_id = f"carmon-gateway-{self.car_id}-{os.getpid()}"
        client = mqtt.Client(
            mqtt.CallbackAPIVersion.VERSION2,
            client_id=self.client_id,
            protocol=mqtt.MQTTv311,
        )
        client.on_connect = self._on_connect
        client.on_disconnect = self._on_disconnect
        client.on_message = self._on_message
        client.reconnect_delay_set(min_delay=1, max_delay=10)

        if self.args.mqtt_user:
            client.username_pw_set(self.args.mqtt_user, self.args.mqtt_pass)

        if not self.args.no_tls:
            ca = Path(self.args.mqtt_ca)
            if not ca.is_file():
                raise FileNotFoundError(
                    f"CA certificate not found: {ca}\n"
                    "Run the broker once (it creates scripts/certs) or pass --mqtt-ca."
                )
            client.tls_set(
                ca_certs=str(ca),
                cert_reqs=ssl.CERT_REQUIRED,
                tls_version=ssl.PROTOCOL_TLS_CLIENT,
            )
            client.tls_insecure_set(False)

        # Last Will: the app sees the car go offline if this process dies.
        client.will_set(
            self.topic_availability,
            json.dumps({"carId": self.car_id, "online": False, "ts": now_ms()}),
            qos=1,
            retain=True,
        )
        return client

    def _on_connect(self, client, userdata, flags, reason_code, properties) -> None:
        if reason_code != 0:
            log(f"MQTT connect refused: {reason_code}")
            return

        scheme = "mqtt" if self.args.no_tls else "mqtts"
        log(f"MQTT connected {scheme}://{self.args.mqtt_host}:{self.args.mqtt_port} as {self.client_id}")
        self.publish_availability(self.serial_ok)
        client.subscribe(self.topic_command, qos=1)
        log(f"subscribed {self.topic_command}")
        log(f"publishing {self.topic_state} and {self.topic_telemetry} for {self.car_id}")

    def _on_disconnect(self, client, userdata, flags, reason_code, properties) -> None:
        if reason_code != 0:
            log(f"MQTT disconnected ({reason_code}); reconnecting")
        else:
            log("MQTT disconnected")

    def publish_availability(self, online: bool) -> None:
        if not self.mqtt.is_connected():
            return
        payload = json.dumps({"carId": self.car_id, "online": online, "ts": now_ms()})
        self.mqtt.publish(self.topic_availability, payload, qos=1, retain=True)
        log(f"MQTT availability online={online}")

    # -- serial status -----------------------------------------------------
    def on_serial_status(self, ok: bool, detail: str) -> None:
        self.serial_ok = ok
        if ok:
            log(f"USB CDC open on {detail} (STM32 F746)")
            self.publish_availability(True)
        else:
            log(f"USB CDC unavailable: {detail}")
            self.publish_availability(False)

    # -- CAN -> MQTT -------------------------------------------------------
    def on_can_frame(self, frame: CanFrame) -> None:
        if frame.can_id == 0x123:
            log(f"CAN 0x123 legacy dlc={frame.dlc} ignored (demo frame)")
            return

        if frame.can_id == ID_ENGINE_LOCK and frame.dlc >= 2:
            self._update_state(self._apply_engine, frame.data)
        elif frame.can_id == ID_DOOR_LOCK and frame.dlc >= 6:
            self._update_state(self._apply_doors, frame.data)
        elif frame.can_id == ID_WINDOW_CTRL and frame.dlc >= 3:
            self._update_state(self._apply_window, frame.data)
        elif frame.can_id == ID_CLIMATE and frame.dlc >= 3:
            self._update_state(self._apply_climate, frame.data)
        elif frame.can_id == ID_LIGHTS and frame.dlc >= 1:
            self._update_state(self._apply_lights, frame.data)
        elif frame.can_id == ID_TRUNK and frame.dlc >= 1:
            self._update_state(self._apply_trunk, frame.data)
        elif frame.can_id == ID_TELEMETRY and frame.dlc >= 3:
            self._publish_telemetry(frame.data)
        elif frame.can_id == ID_HORN:
            log(f"CAN 0x180006 HORN state (not published)")
        else:
            log(f"CAN 0x{frame.can_id:06X} dlc={frame.dlc} ignored (not a carMon state frame)")

    def _update_state(self, apply_fn: Callable[[bytes], None], data: bytes) -> None:
        with self.lock:
            apply_fn(data)
            self.state["ts"] = now_ms()
            payload = json.dumps(self.state, separators=(",", ":"))
        self.mqtt.publish(self.topic_state, payload, qos=1, retain=True)
        log(f"MQTT state -> {self.topic_state} engine={self.state['engineRunning']}")
        self.check_pending()

    def _apply_engine(self, data: bytes) -> None:
        self.engine_on = 1 if data[0] else 0
        self.lock_mech = 1 if data[1] else 0
        self.state["engineRunning"] = bool(self.engine_on)
        self.seen_state_ids.add(ID_ENGINE_LOCK)

    def _apply_doors(self, data: bytes) -> None:
        for index, key in enumerate(DOOR_KEYS):
            byte = data[index]
            self.state["doors"][key]["locked"] = bool(byte & DOOR_LOCKED)
            self.state["doors"][key]["closed"] = bool(byte & DOOR_CLOSED)

        trunk = data[4]
        hood = data[5]
        self.state["doors"]["trunk"]["locked"] = bool(trunk & DOOR_LOCKED)
        self.state["doors"]["trunk"]["closed"] = bool(trunk & DOOR_CLOSED)
        self.state["doors"]["hood"]["locked"] = bool(hood & DOOR_LOCKED)
        self.state["doors"]["hood"]["closed"] = bool(hood & DOOR_CLOSED)

        # The F407 mirrors the front-left lock into lockMech.
        self.lock_mech = 1 if (data[0] & DOOR_LOCKED) else 0
        self.seen_state_ids.add(ID_DOOR_LOCK)

    def _apply_window(self, data: bytes) -> None:
        window_id = data[1]
        position = data[2]
        if window_id >= len(DOOR_KEYS) or position > 100:
            return
        self.state["doors"][DOOR_KEYS[window_id]]["windowPosition"] = int(position)
        self.seen_state_ids.add(ID_WINDOW_CTRL)

    def _apply_climate(self, data: bytes) -> None:
        self.state["climate"] = {
            "targetTempC": int(data[0]),
            "fanSpeed": int(data[1]),
            "acOn": bool(data[2]),
        }
        self.seen_state_ids.add(ID_CLIMATE)

    def _apply_lights(self, data: bytes) -> None:
        mask = data[0]
        self.state["lights"] = {
            "headlights": bool(mask & LIGHT_BITS["headlights"]),
            "highBeams": bool(mask & LIGHT_BITS["highBeams"]),
            "hazards": bool(mask & LIGHT_BITS["hazards"]),
            "interior": bool(mask & LIGHT_BITS["interior"]),
        }
        self.seen_state_ids.add(ID_LIGHTS)

    def _apply_trunk(self, data: bytes) -> None:
        # TRUNK state: 0 = closed, 1 = open.
        self.state["doors"]["trunk"]["closed"] = data[0] == 0
        self.seen_state_ids.add(ID_TRUNK)

    def _publish_telemetry(self, data: bytes) -> None:
        speed = None if data[0] == 255 else int(data[0])
        fuel = None if data[1] == 255 or data[1] > 100 else int(data[1])
        temp = None if data[2] == 255 else int(data[2]) - 40

        telemetry = {
            "carId": self.car_id,
            "ts": now_ms(),
            "speed": speed,
            "fuelPercent": fuel,
            "batteryPercent": None,
            "engineTempC": temp,
            "cabinTempC": None,
            "lat": None,
            "lon": None,
            "odometerKm": None,
        }
        self.last_telemetry_ts = telemetry["ts"]
        self.mqtt.publish(
            self.topic_telemetry,
            json.dumps(telemetry, separators=(",", ":")),
            qos=0,
            retain=False,
        )
        log(
            f"MQTT telemetry -> {self.topic_telemetry} "
            f"speed={speed} fuel={fuel} temp={temp}C"
        )
        # A telemetry.request (RTR poll) confirms on the NEXT telemetry frame.
        self.check_pending()

    # -- MQTT command -> CAN ----------------------------------------------
    def _on_message(self, client, userdata, message) -> None:
        if message.topic != self.topic_command:
            return

        try:
            command = json.loads(message.payload.decode("utf-8"))
        except Exception:
            log("command: invalid JSON, ignored")
            return

        command_id = command.get("id")
        action = command.get("action")
        params = command.get("params") or {}
        expires_at = command.get("expiresAt")

        if not isinstance(command_id, str) or not command_id:
            log("command: missing id, ignored")
            return
        if action not in ACTION_NAMES:
            self.ack(command_id, "rejected", "unsupported action")
            return
        if not isinstance(params, dict):
            self.ack(command_id, "rejected", "invalid param")
            return
        if not isinstance(expires_at, (int, float)) or isinstance(expires_at, bool):
            self.ack(command_id, "rejected", "invalid param")
            return
        if expires_at < now_ms():
            self.ack(command_id, "rejected", "expired")
            return

        # A QoS 1 redelivery while the first copy is still in flight must not
        # actuate the car twice, and must not race the eventual done ack.
        with self.pending_lock:
            if command_id in self.pending:
                log(f"command {command_id}: duplicate while pending, ignored")
                return
            if command_id in self.seen_ids:
                self.ack(command_id, "rejected", "duplicate")
                return
            self.seen_ids[command_id] = time.monotonic()
            while len(self.seen_ids) > 256:
                self.seen_ids.popitem(last=False)

        try:
            can_id, data, confirm, immediate = self.build_command(action, params)
        except ValueError as exc:
            self.ack(command_id, "rejected", str(exc))
            return

        if not self.serial_ok:
            self.ack(command_id, "rejected", "offline")
            return

        log(f"command {action} id={command_id} params={json.dumps(params, separators=(',', ':'))}")
        self.ack(command_id, "accepted", None)

        if immediate:
            if not self.serial.send_v2(can_id, data):
                self.ack(command_id, "rejected", "offline")
                return
            self.ack(command_id, "done", None)
            return

        pending = PendingCommand(
            command_id=command_id,
            action=action,
            deadline=time.monotonic() + CONFIRM_TIMEOUT_S,
            confirm=confirm,
        )
        # Register before sending: the F407 can answer faster than this thread
        # returns from write().
        with self.pending_lock:
            self.pending[command_id] = pending

        if not self.serial.send_v2(can_id, data):
            with self.pending_lock:
                self.pending.pop(command_id, None)
            self.ack(command_id, "rejected", "offline")
            return

        # Idempotent commands (already at the target) confirm immediately.
        self.check_pending()

    def build_command(
        self, action: str, params: dict
    ) -> tuple[int, list[int], Callable[["Gateway"], bool], bool]:
        """Return (can_id, data, confirm_fn, immediate_done)."""
        if action == "lock.set":
            locked = params.get("locked")
            if not isinstance(locked, bool):
                raise ValueError("invalid param: locked must be boolean")
            self._require_state(ID_DOOR_LOCK, action)

            with self.lock:
                data = [OP_WRITE]
                for key in DOOR_KEYS:
                    door = self.state["doors"][key]
                    data.append(
                        (DOOR_LOCKED if locked else 0)
                        | (DOOR_CLOSED if door["closed"] else 0)
                    )
                for key in ("trunk", "hood"):
                    door = self.state["doors"][key]
                    data.append(
                        (DOOR_LOCKED if locked else 0)
                        | (DOOR_CLOSED if door["closed"] else 0)
                    )
                data.append(0)

            def confirm(gateway: "Gateway") -> bool:
                with gateway.lock:
                    return all(
                        gateway.state["doors"][key]["locked"] == locked
                        for key in (*DOOR_KEYS, "trunk", "hood")
                    )

            return ID_DOOR_LOCK, data, confirm, False

        if action == "window.set":
            window = params.get("window")
            position = params.get("position")
            if window not in WINDOW_IDS:
                raise ValueError("invalid param: window")
            if (
                not isinstance(position, (int, float))
                or isinstance(position, bool)
                or not 0 <= position <= 100
            ):
                raise ValueError("invalid param: position must be 0..100")
            self._require_state(ID_WINDOW_CTRL, action)

            window_id = WINDOW_IDS[window]
            target = int(round(position))
            with self.lock:
                current = self.state["doors"][window]["windowPosition"]
            expected = int(current) if current is not None else 0

            def confirm(gateway: "Gateway") -> bool:
                with gateway.lock:
                    return gateway.state["doors"][window]["windowPosition"] == target

            return (
                ID_WINDOW_CTRL,
                [OP_WRITE_EXPECTED, window_id, target, expected],
                confirm,
                False,
            )

        if action in ("engine.start", "engine.stop"):
            self._require_state(ID_ENGINE_LOCK, action)
            target_on = action == "engine.start"
            with self.lock:
                lock_mech = 1 if self.lock_mech else 0

            def confirm(gateway: "Gateway") -> bool:
                with gateway.lock:
                    return gateway.state["engineRunning"] == target_on

            return (
                ID_ENGINE_LOCK,
                [OP_WRITE, 1 if target_on else 0, lock_mech],
                confirm,
                False,
            )

        if action == "climate.set":
            temp = params.get("targetTempC")
            fan = params.get("fanSpeed")
            ac_on = params.get("acOn")
            if (
                not isinstance(temp, (int, float))
                or isinstance(temp, bool)
                or not 16 <= temp <= 30
            ):
                raise ValueError("invalid param: targetTempC must be 16..30")
            if (
                not isinstance(fan, (int, float))
                or isinstance(fan, bool)
                or not 0 <= fan <= 100
            ):
                raise ValueError("invalid param: fanSpeed must be 0..100")
            if not isinstance(ac_on, bool):
                raise ValueError("invalid param: acOn must be boolean")

            temp_i = int(round(temp))
            fan_i = int(round(fan))

            def confirm(gateway: "Gateway") -> bool:
                with gateway.lock:
                    climate = gateway.state["climate"]
                    return (
                        climate is not None
                        and climate["targetTempC"] == temp_i
                        and climate["fanSpeed"] == fan_i
                        and climate["acOn"] == ac_on
                    )

            return (
                ID_CLIMATE,
                [OP_WRITE, temp_i, fan_i, 1 if ac_on else 0],
                confirm,
                False,
            )

        if action == "lights.set":
            self._require_state(ID_LIGHTS, action)
            with self.lock:
                current = self.state["lights"] or {key: False for key in LIGHT_KEYS}
                merged = dict(current)
                for key in LIGHT_KEYS:
                    if key in params:
                        if not isinstance(params[key], bool):
                            raise ValueError(f"invalid param: {key} must be boolean")
                        merged[key] = params[key]

            mask = 0
            for key in LIGHT_KEYS:
                if merged[key]:
                    mask |= LIGHT_BITS[key]

            def confirm(gateway: "Gateway") -> bool:
                with gateway.lock:
                    return gateway.state["lights"] == merged

            return ID_LIGHTS, [OP_WRITE, mask], confirm, False

        if action == "trunk.open":
            def confirm(gateway: "Gateway") -> bool:
                with gateway.lock:
                    return gateway.state["doors"]["trunk"]["closed"] is False

            return ID_TRUNK, [OP_WRITE, 1], confirm, False

        if action == "horn.trigger":
            duration = params.get("durationMs", 300)
            if (
                not isinstance(duration, (int, float))
                or isinstance(duration, bool)
                or duration <= 0
            ):
                raise ValueError("invalid param: durationMs must be positive")
            duration_i = int(round(duration))
            if duration_i > 5000:
                raise ValueError("invalid param: durationMs must be <= 5000")
            # The F407 has no horn state frame; this is a one-shot action.
            return ID_HORN, [OP_WRITE, duration_i & 0xFF, (duration_i >> 8) & 0xFF], lambda _g: True, True

        if action == "telemetry.request":
            # Extension: empty v2 payload for TELEMETRY is the F746's poll
            # sentinel — it queues a CAN remote frame (RTR=1, DLC=3) and the
            # F407 answers immediately with a fresh telemetry data frame.
            # Confirm when a telemetry publish newer than this request lands.
            previous_ts = self.last_telemetry_ts

            def confirm(gateway: "Gateway") -> bool:
                return gateway.last_telemetry_ts > previous_ts

            return ID_TELEMETRY, [], confirm, False

        raise ValueError("unsupported action")

    def _require_state(self, can_id: int, action: str) -> None:
        if can_id not in self.seen_state_ids:
            raise ValueError(f"state not ready for {action} (waiting for CAN 0x{can_id:06X})")

    # -- acknowledgements --------------------------------------------------
    def ack(self, command_id: str, status: str, reason: Optional[str]) -> None:
        payload = json.dumps(
            {
                "commandId": command_id,
                "status": status,
                "reason": reason,
                "ts": now_ms(),
            },
            separators=(",", ":"),
        )
        self.mqtt.publish(self.topic_ack, payload, qos=1, retain=False)
        log(f"MQTT ack {status}{'' if reason is None else f' ({reason})'} -> {command_id}")

    def check_pending(self) -> None:
        completed: list[PendingCommand] = []
        with self.pending_lock:
            for command_id, pending in list(self.pending.items()):
                try:
                    matched = pending.confirm(self)
                except Exception:
                    matched = False
                if matched:
                    completed.append(pending)
                    del self.pending[command_id]

        for pending in completed:
            self.ack(pending.command_id, "done", None)

    def _timeout_loop(self) -> None:
        while not self.stop_event.is_set():
            now = time.monotonic()
            expired: list[PendingCommand] = []
            with self.pending_lock:
                for command_id, pending in list(self.pending.items()):
                    if now >= pending.deadline:
                        expired.append(pending)
                        del self.pending[command_id]

            for pending in expired:
                # A stale WRITE_EXPECTED is the documented failure: the F407
                # refuses it and sends no state frame, so it ends here.
                reason = "stale" if pending.action == "window.set" else "timeout"
                self.ack(pending.command_id, "rejected", reason)

            self.stop_event.wait(0.1)

    # -- run ---------------------------------------------------------------
    def run(self) -> None:
        log(f"carMon gateway starting for {self.car_id}")
        log(f"topics: {self.topic_state} | {self.topic_telemetry} | {self.topic_command} | {self.topic_ack}")
        if self.args.no_tls:
            log("MQTT TLS disabled (--no-tls)")
        else:
            log(f"MQTT TLS CA: {self.args.mqtt_ca}")

        self.serial.start()
        self.timeout_thread.start()

        while not self.stop_event.is_set():
            try:
                self.mqtt.connect(
                    self.args.mqtt_host,
                    self.args.mqtt_port,
                    keepalive=30,
                )
                self.mqtt.loop_forever()
            except KeyboardInterrupt:
                break
            except Exception as exc:
                log(f"MQTT connection failed: {exc}; retrying in 3 s")
                self.stop_event.wait(3.0)

    def shutdown(self) -> None:
        log("shutting down")
        self.stop_event.set()
        if self.mqtt.is_connected():
            payload = json.dumps(
                {"carId": self.car_id, "online": False, "ts": now_ms()}
            )
            info = self.mqtt.publish(self.topic_availability, payload, qos=1, retain=True)
            try:
                info.wait_for_publish(timeout=1.0)
            except Exception:
                pass
            self.mqtt.disconnect()
        self.serial.stop()


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------

def default_ca_path() -> str:
    # gateway/ is inside the carMon project: ../scripts/certs/carmon-dev.crt
    return str(Path(__file__).resolve().parent.parent / "scripts" / "certs" / "carmon-dev.crt")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="carMon MQTT(TLS) <-> STM32F746 USB CDC <-> CAN gateway"
    )
    parser.add_argument("--car-id", default=os.getenv("EXPO_PUBLIC_MQTT_CAR_ID", "car-001"))
    parser.add_argument("--port", default=os.getenv("CARMON_SERIAL_PORT"), help="USB CDC COM port, e.g. COM5")
    parser.add_argument("--list", action="store_true", help="list serial ports and exit")
    parser.add_argument("--mqtt-host", default=os.getenv("CARMON_MQTT_HOST", "127.0.0.1"))
    parser.add_argument(
        "--mqtt-port",
        type=int,
        default=int(os.getenv("CARMON_MQTT_PORT", "8883")),
        help="8883 for MQTT over TLS (default), 1883 plaintext",
    )
    parser.add_argument("--mqtt-ca", default=os.getenv("CARMON_MQTT_CA", default_ca_path()))
    parser.add_argument("--mqtt-user", default=os.getenv("CARMON_MQTT_USER"))
    parser.add_argument("--mqtt-pass", default=os.getenv("CARMON_MQTT_PASS"))
    parser.add_argument("--no-tls", action="store_true", help="plain MQTT (broker --plaintext)")
    return parser.parse_args()


def list_serial_ports() -> None:
    ports = list(list_ports.comports())
    if not ports:
        print("No serial ports found.")
        return
    print("Serial ports:")
    for port in ports:
        marker = ""
        if port.vid == 0x0483 and port.pid == 0x5740:
            marker = "  <-- STM32 F746 USB CDC"
        elif port.vid == 0x0483:
            marker = "  <-- ST-Link (debug console, not the data port)"
        print(f"  {port.device:8} {port.description}{marker}")


def main() -> int:
    args = parse_args()
    if args.list:
        list_serial_ports()
        return 0

    try:
        gateway = Gateway(args)
    except Exception as exc:
        log(f"startup failed: {exc}")
        return 1

    try:
        gateway.run()
    except KeyboardInterrupt:
        pass
    finally:
        gateway.shutdown()
    return 0


if __name__ == "__main__":
    sys.exit(main())
