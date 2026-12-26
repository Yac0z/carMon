#!/usr/bin/env python3
"""Live TLS round-trip against the dev broker, without the STM32 boards.

The gateway runs for real (paho + TLS + the carMon topics); only the USB CDC
link is replaced by a recorder, so the test can inject the exact frames the
F407 would send. This proves the PC side of the chain:

    app command -> broker -> gateway -> (recorded USB frame)
    injected CAN state -> gateway -> broker -> app state/telemetry/ack

Run the broker first:
    npm run broker:real
Then:
    python gateway/test_mqtt_e2e.py
"""

from __future__ import annotations

import argparse
import json
import threading
import time
import uuid
from pathlib import Path

import paho.mqtt.client as mqtt

from carmon_gateway import (
    DOOR_KEYS,
    CanFrame,
    Gateway,
    ID_CLIMATE,
    ID_DOOR_LOCK,
    ID_ENGINE_LOCK,
    ID_LIGHTS,
    ID_TELEMETRY,
    ID_TRUNK,
    ID_WINDOW_CTRL,
    now_ms,
)

HOST = "127.0.0.1"
PORT = 8883
CA = Path(__file__).resolve().parent.parent / "scripts" / "certs" / "carmon-dev.crt"
CAR_ID = "car-001"


class FakeSerial:
    def __init__(self) -> None:
        self.frames: list[tuple[int, list[int]]] = []

    def send_v2(self, can_id: int, data: list[int]) -> bool:
        self.frames.append((can_id, list(data)))
        return True


class Collector:
    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.messages: list[tuple[str, dict]] = []
        self.connected = threading.Event()

    def on_connect(self, client, userdata, flags, reason_code, properties):
        if reason_code == 0:
            client.subscribe(
                [
                    (f"car/{CAR_ID}/state", 1),
                    (f"car/{CAR_ID}/telemetry", 0),
                    (f"car/{CAR_ID}/command/ack", 1),
                ]
            )
            self.connected.set()

    def on_message(self, client, userdata, message):
        try:
            payload = json.loads(message.payload.decode())
        except Exception:
            return
        with self.lock:
            self.messages.append((message.topic, payload))

    def find(self, topic_suffix: str, predicate, timeout: float = 3.0):
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            with self.lock:
                for topic, payload in self.messages:
                    if topic.endswith(topic_suffix) and predicate(payload):
                        return payload
            time.sleep(0.02)
        return None


def main() -> int:
    args = argparse.Namespace(
        car_id=CAR_ID,
        port=None,
        list=False,
        mqtt_host=HOST,
        mqtt_port=PORT,
        mqtt_ca=str(CA),
        mqtt_user=None,
        mqtt_pass=None,
        no_tls=False,
    )

    gateway = Gateway(args)
    gateway.serial = FakeSerial()
    gateway.serial_ok = True
    gateway.mqtt.connect(HOST, PORT, keepalive=30)
    gateway.mqtt.loop_start()

    collector = Collector()
    app = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=f"carmon-test-{uuid.uuid4().hex[:8]}")
    app.tls_set(ca_certs=str(CA))
    app.on_connect = collector.on_connect
    app.on_message = collector.on_message
    app.connect(HOST, PORT, keepalive=30)
    app.loop_start()

    try:
        if not gateway.mqtt.is_connected():
            raise RuntimeError("gateway MQTT client did not connect")
        if not collector.connected.wait(5):
            raise RuntimeError("test app did not connect/subscribe")
        time.sleep(0.3)

        # 1. Car -> app: feed the F407 boot state and one telemetry frame.
        gateway.on_can_frame(CanFrame(ID_ENGINE_LOCK, 2, bytes([0, 1])))
        gateway.on_can_frame(
            CanFrame(ID_DOOR_LOCK, 8, bytes([0x03, 0x03, 0x03, 0x03, 0x03, 0x03, 0, 0]))
        )
        for window in range(4):
            gateway.on_can_frame(CanFrame(ID_WINDOW_CTRL, 4, bytes([0, window, 0, 0])))
        gateway.on_can_frame(CanFrame(ID_CLIMATE, 3, bytes([22, 40, 0])))
        gateway.on_can_frame(CanFrame(ID_LIGHTS, 1, bytes([0x01])))
        gateway.on_can_frame(CanFrame(ID_TRUNK, 1, bytes([0])))
        gateway.on_can_frame(CanFrame(ID_TELEMETRY, 3, bytes([50, 60, 130])))

        state = collector.find(
            "/state",
            lambda p: p.get("carId") == CAR_ID
            and p.get("doors", {}).get("frontLeft", {}).get("windowPosition") == 0
            and p.get("climate") is not None
            and p.get("lights") is not None,
        )
        if state is None:
            raise RuntimeError("no complete state received over MQTT")
        assert state["engineRunning"] is False
        assert state["doors"]["frontLeft"]["closed"] is True
        assert state["doors"]["frontLeft"]["windowPosition"] == 0
        assert state["climate"]["targetTempC"] == 22
        assert state["lights"]["headlights"] is True

        telemetry = collector.find("/telemetry", lambda p: p.get("speed") == 50)
        if telemetry is None:
            raise RuntimeError("no telemetry received over MQTT")
        assert telemetry["fuelPercent"] == 60
        assert telemetry["engineTempC"] == 90
        print("PASS car -> app: state + telemetry over TLS")

        # 2. App -> car: window.set frontLeft 60, expected 0.
        command_id = str(uuid.uuid4())
        command = {
            "id": command_id,
            "action": "window.set",
            "params": {"window": "frontLeft", "position": 60},
            "ts": now_ms(),
            "expiresAt": now_ms() + 8000,
        }
        app.publish(f"car/{CAR_ID}/command", json.dumps(command), qos=1)

        accepted = collector.find(
            "/command/ack",
            lambda p: p.get("commandId") == command_id and p.get("status") == "accepted",
        )
        if accepted is None:
            raise RuntimeError("no accepted ack over MQTT")
        assert gateway.serial.frames[-1] == (ID_WINDOW_CTRL, [2, 0, 60, 0])

        # The F407 confirms with the payload-only READ frame.
        gateway.on_can_frame(CanFrame(ID_WINDOW_CTRL, 4, bytes([0, 0, 60, 0])))
        done = collector.find(
            "/command/ack",
            lambda p: p.get("commandId") == command_id and p.get("status") == "done",
        )
        if done is None:
            raise RuntimeError("no done ack over MQTT")
        print("PASS app -> car: command encoded, accepted, confirmed done over TLS")

        # 3. The command must not actuate twice on a QoS 1 redelivery.
        frames_before = len(gateway.serial.frames)
        app.publish(f"car/{CAR_ID}/command", json.dumps(command), qos=1)
        time.sleep(0.5)
        assert len(gateway.serial.frames) == frames_before
        duplicate = collector.find(
            "/command/ack",
            lambda p: p.get("commandId") == command_id and p.get("status") == "rejected",
        )
        assert duplicate is not None and duplicate["reason"] == "duplicate"
        print("PASS duplicate command rejected without a second CAN frame")

        print("\nLive TLS gateway round-trip passed.")
        return 0
    finally:
        app.loop_stop()
        app.disconnect()
        gateway.mqtt.loop_stop()
        gateway.mqtt.disconnect()


if __name__ == "__main__":
    raise SystemExit(main())
