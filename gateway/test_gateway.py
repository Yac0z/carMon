#!/usr/bin/env python3
"""Offline checks for gateway/carmon_gateway.py.

These do not need the STM32 boards or a broker: they feed the exact CAN frames
the F407 sends, assert the MQTT JSON, and assert the command frames the app's
actions must produce (doc/CAN_IDS.md section 2.1).

Run:
    python gateway/test_gateway.py
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from carmon_gateway import (  # noqa: E402
    DOOR_KEYS,
    FrameParser,
    Gateway,
    ID_CLIMATE,
    ID_DOOR_LOCK,
    ID_ENGINE_LOCK,
    ID_HORN,
    ID_LIGHTS,
    ID_TELEMETRY,
    ID_TRUNK,
    ID_WINDOW_CTRL,
    CanFrame,
    now_ms,
)

CA = Path(__file__).resolve().parent.parent / "scripts" / "certs" / "carmon-dev.crt"


class FakeInfo:
    def wait_for_publish(self, timeout=None):
        return True


class FakeMqtt:
    def __init__(self) -> None:
        self.published: list[tuple[str, str, int, bool]] = []

    def is_connected(self) -> bool:
        return True

    def publish(self, topic, payload=None, qos=0, retain=False):
        self.published.append((topic, payload, qos, retain))
        return FakeInfo()


class FakeSerial:
    def __init__(self) -> None:
        self.frames: list[tuple[int, list[int]]] = []

    def send_v2(self, can_id: int, data: list[int]) -> bool:
        self.frames.append((can_id, list(data)))
        return True


class FakeMessage:
    def __init__(self, topic: str, payload: dict) -> None:
        self.topic = topic
        self.payload = json.dumps(payload).encode()


def make_gateway() -> Gateway:
    args = argparse.Namespace(
        car_id="car-001",
        port=None,
        list=False,
        mqtt_host="127.0.0.1",
        mqtt_port=8883,
        mqtt_ca=str(CA),
        mqtt_user=None,
        mqtt_pass=None,
        no_tls=False,
    )
    gateway = Gateway(args)
    gateway.mqtt = FakeMqtt()
    gateway.serial = FakeSerial()
    gateway.serial_ok = True
    return gateway


def acks(gateway: Gateway) -> list[dict]:
    return [
        json.loads(payload)
        for topic, payload, _qos, _retain in gateway.mqtt.published
        if topic.endswith("/command/ack")
    ]


def states(gateway: Gateway) -> list[dict]:
    return [
        json.loads(payload)
        for topic, payload, _qos, _retain in gateway.mqtt.published
        if topic.endswith("/state")
    ]


def telemetry(gateway: Gateway) -> list[dict]:
    return [
        json.loads(payload)
        for topic, payload, _qos, _retain in gateway.mqtt.published
        if topic.endswith("/telemetry")
    ]


def feed_all_state(gateway: Gateway) -> None:
    """Exactly the frames the F407 emits at boot (payload-only state)."""
    gateway.on_can_frame(CanFrame(ID_ENGINE_LOCK, 2, bytes([0, 1])))
    gateway.on_can_frame(CanFrame(ID_DOOR_LOCK, 8, bytes([0x03, 0x03, 0x03, 0x03, 0x03, 0x03, 0, 0])))
    for window in range(4):
        gateway.on_can_frame(CanFrame(ID_WINDOW_CTRL, 4, bytes([0, window, 0, 0])))
    gateway.on_can_frame(CanFrame(ID_CLIMATE, 3, bytes([22, 40, 0])))
    gateway.on_can_frame(CanFrame(ID_LIGHTS, 1, bytes([0x01])))
    gateway.on_can_frame(CanFrame(ID_TRUNK, 1, bytes([0])))


def test_parser() -> None:
    # v2 telemetry, split across two USB reads.
    parser = FrameParser()
    assert parser.feed(bytes.fromhex("00 18 00 07 03 32")) == []
    frames = parser.feed(bytes.fromhex("3C 5A 00 00 00 00 00"))
    assert len(frames) == 1
    assert frames[0].can_id == 0x180007
    assert frames[0].dlc == 3
    assert frames[0].data == bytes([0x32, 0x3C, 0x5A])

    # v1 legacy and v2 in one read.
    parser = FrameParser()
    frames = parser.feed(
        bytes.fromhex("01 23 04 AA BB CC 04 00 00 00 00")
        + bytes.fromhex("00 18 00 04 01 09 00 00 00 00 00 00 00")
    )
    assert len(frames) == 2
    assert (frames[0].can_id, frames[0].dlc, frames[0].data) == (0x123, 4, bytes([0xAA, 0xBB, 0xCC, 0x04]))
    assert (frames[1].can_id, frames[1].dlc, frames[1].data) == (0x180004, 1, bytes([0x09]))

    # A stray byte before a valid frame is dropped, not swallowed.
    parser = FrameParser()
    frames = parser.feed(b"\xFF" + bytes.fromhex("00 18 00 05 01 01 00 00 00 00 00 00 00"))
    assert len(frames) == 1 and frames[0].can_id == 0x180005
    assert parser.resync_bytes == 1

    print("PASS parser: v2 split/coalesced, v1 legacy, resync")


def test_state_and_telemetry() -> None:
    gateway = make_gateway()
    gateway.on_can_frame(CanFrame(ID_ENGINE_LOCK, 2, bytes([1, 1])))
    gateway.on_can_frame(
        CanFrame(ID_DOOR_LOCK, 8, bytes([0x03, 0x02, 0x00, 0x00, 0x03, 0x03, 0, 0]))
    )
    for window in range(4):
        gateway.on_can_frame(CanFrame(ID_WINDOW_CTRL, 4, bytes([0, window, 0, 0])))
    gateway.on_can_frame(CanFrame(ID_WINDOW_CTRL, 4, bytes([0, 1, 60, 0])))
    gateway.on_can_frame(CanFrame(ID_CLIMATE, 3, bytes([24, 55, 1])))
    gateway.on_can_frame(CanFrame(ID_LIGHTS, 1, bytes([0x0D])))
    gateway.on_can_frame(CanFrame(ID_TRUNK, 1, bytes([1])))
    gateway.on_can_frame(CanFrame(ID_TELEMETRY, 3, bytes([50, 60, 130])))

    latest = states(gateway)[-1]
    assert latest["carId"] == "car-001"
    assert latest["engineRunning"] is True
    assert latest["doors"]["frontLeft"] == {"locked": True, "closed": True, "windowPosition": 0}
    assert latest["doors"]["frontRight"] == {"locked": False, "closed": True, "windowPosition": 60}
    assert latest["doors"]["rearLeft"] == {"locked": False, "closed": False, "windowPosition": 0}
    assert latest["doors"]["rearRight"] == {"locked": False, "closed": False, "windowPosition": 0}
    assert latest["doors"]["trunk"] == {"locked": True, "closed": False}
    assert latest["doors"]["hood"] == {"locked": True, "closed": True}
    assert latest["climate"] == {"targetTempC": 24, "fanSpeed": 55, "acOn": True}
    assert latest["lights"] == {
        "headlights": True,
        "highBeams": False,
        "hazards": True,
        "interior": True,
    }

    latest_telemetry = telemetry(gateway)[-1]
    assert latest_telemetry["speed"] == 50
    assert latest_telemetry["fuelPercent"] == 60
    assert latest_telemetry["engineTempC"] == 90
    assert latest_telemetry["batteryPercent"] is None
    assert latest_telemetry["lat"] is None

    # 255 means "invalid", not a real value.
    gateway.on_can_frame(CanFrame(ID_TELEMETRY, 3, bytes([255, 255, 255])))
    invalid = telemetry(gateway)[-1]
    assert invalid["speed"] is None and invalid["fuelPercent"] is None and invalid["engineTempC"] is None

    print("PASS state/telemetry: all 0x18000x payloads map to schema-valid JSON")


def test_command_encoders() -> None:
    gateway = make_gateway()
    feed_all_state(gateway)

    # lock.set: bit0 = locked, bit1 = closed for all six door bytes.
    can_id, data, _confirm, immediate = gateway.build_command("lock.set", {"locked": True})
    assert (can_id, data, immediate) == (
        ID_DOOR_LOCK,
        [1, 3, 3, 3, 3, 3, 3, 0],
        False,
    )

    # window.set: WRITE_EXPECTED, current position is expected.
    can_id, data, _confirm, immediate = gateway.build_command(
        "window.set", {"window": "frontRight", "position": 60}
    )
    assert (can_id, data, immediate) == (ID_WINDOW_CTRL, [2, 1, 60, 0], False)

    # engine.start carries the current lockMech.
    can_id, data, _confirm, immediate = gateway.build_command("engine.start", {})
    assert (can_id, data, immediate) == (ID_ENGINE_LOCK, [1, 1, 1], False)

    # climate.set replaces all three fields.
    can_id, data, _confirm, immediate = gateway.build_command(
        "climate.set", {"targetTempC": 24, "fanSpeed": 55, "acOn": True}
    )
    assert (can_id, data, immediate) == (ID_CLIMATE, [1, 24, 55, 1], False)

    # lights.set merges the partial app params with the last state (0x01).
    can_id, data, _confirm, immediate = gateway.build_command(
        "lights.set", {"interior": True}
    )
    assert (can_id, data, immediate) == (ID_LIGHTS, [1, 0x09], False)

    can_id, data, _confirm, immediate = gateway.build_command("trunk.open", {})
    assert (can_id, data, immediate) == (ID_TRUNK, [1, 1], False)

    can_id, data, _confirm, immediate = gateway.build_command(
        "horn.trigger", {"durationMs": 800}
    )
    assert (can_id, data, immediate) == (ID_HORN, [1, 0x20, 0x03], True)

    # lockMech follows the car, so engine commands never silently unlock it.
    gateway.on_can_frame(CanFrame(ID_ENGINE_LOCK, 2, bytes([0, 0])))
    _can_id, data, _confirm, _immediate = gateway.build_command("engine.start", {})
    assert data == [1, 1, 0]

    print("PASS encoders: every app action -> the documented CAN frame")


def test_command_lifecycle() -> None:
    gateway = make_gateway()
    feed_all_state(gateway)

    command = {
        "id": "550e8400-e29b-41d4-a716-446655440000",
        "action": "window.set",
        "params": {"window": "frontLeft", "position": 60},
        "ts": now_ms(),
        "expiresAt": now_ms() + 8000,
    }
    gateway._on_message(None, None, FakeMessage(gateway.topic_command, command))

    assert gateway.serial.frames[-1] == (ID_WINDOW_CTRL, [2, 0, 60, 0])
    assert [a["status"] for a in acks(gateway)] == ["accepted"]

    # The F407 confirms with a payload-only READ frame.
    gateway.on_can_frame(CanFrame(ID_WINDOW_CTRL, 4, bytes([0, 0, 60, 0])))
    assert [a["status"] for a in acks(gateway)] == ["accepted", "done"]

    # Duplicate id after completion: rejected, no second actuation.
    frame_count = len(gateway.serial.frames)
    gateway._on_message(None, None, FakeMessage(gateway.topic_command, command))
    assert len(gateway.serial.frames) == frame_count
    assert acks(gateway)[-1]["status"] == "rejected"
    assert acks(gateway)[-1]["reason"] == "duplicate"

    # Expired command: rejected before any frame is sent.
    expired = dict(command)
    expired["id"] = "550e8400-e29b-41d4-a716-446655440001"
    expired["expiresAt"] = now_ms() - 1
    gateway._on_message(None, None, FakeMessage(gateway.topic_command, expired))
    assert len(gateway.serial.frames) == frame_count
    assert acks(gateway)[-1]["reason"] == "expired"

    # Unknown state: refuse instead of guessing door/trunk bits.
    fresh = make_gateway()
    lock = {
        "id": "550e8400-e29b-41d4-a716-446655440002",
        "action": "lock.set",
        "params": {"locked": False},
        "ts": now_ms(),
        "expiresAt": now_ms() + 8000,
    }
    fresh._on_message(None, None, FakeMessage(fresh.topic_command, lock))
    assert fresh.serial.frames == []
    assert acks(fresh)[-1]["status"] == "rejected"
    assert "state not ready" in acks(fresh)[-1]["reason"]

    # WRITE_EXPECTED mismatch: no confirming state, timeout reports stale.
    gateway.on_can_frame(CanFrame(ID_WINDOW_CTRL, 4, bytes([0, 0, 0, 0])))
    stale = dict(command)
    stale["id"] = "550e8400-e29b-41d4-a716-446655440003"
    stale["params"] = {"window": "frontLeft", "position": 80}
    gateway._on_message(None, None, FakeMessage(gateway.topic_command, stale))
    with gateway.pending_lock:
        pending = gateway.pending[stale["id"]]
        pending.deadline = time.monotonic() - 1
    gateway.timeout_thread.start()
    time.sleep(0.3)
    gateway.stop_event.set()
    gateway.timeout_thread.join(timeout=2)
    assert acks(gateway)[-1]["status"] == "rejected"
    assert acks(gateway)[-1]["reason"] == "stale"

    print("PASS lifecycle: accepted -> done, duplicate/expired/state-not-ready/stale")


def main() -> int:
    test_parser()
    test_state_and_telemetry()
    test_command_encoders()
    test_command_lifecycle()
    print("\nAll gateway checks passed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
