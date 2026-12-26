# CAN ID Specification & Frame Structure

> Part of the **carMon** documentation set. See [MQTT_CONTRACT.md](MQTT_CONTRACT.md) for the MQTT topic/ack layer that sits above the CAN bridge.

## 1. Purpose

The car hardware bridge (ESP32 + CAN transceiver / OBD‑II dongle / relays) translates between the vehicle's CAN bus and the MQTT broker:

```
MQTT topic (app ⇄ broker)          CAN frame (vehicle bus)
──────────────────────────────────────────────────────────────────────
car/{carId}/state/<group>   ────▶   TX frame on CAN (car → app)
car/{carId}/command/<action> ──▶   TX frame on CAN (app → car)
                                     RX frame on CAN (car → app) ────▶ topic
```

The **CAN ID specification** defines the identifiers and frame encoding used on that bus so that:

1. Multiple logical messages can coexist without arbitration collisions.
2. Safety‑critical messages win arbitration over advisory ones.
3. The app can filter / predict at the frame level.

---

## 2. Arbitration — "best arbitration"

### 2.1 Identifier format

- **29‑bit extended identifiers** are used (CAN FD capable base, extensible to future speed signals).
- The **three most significant bits** of the identifier are the **priority field** (class):
  - `ID >> 26` → priority, where a **lower numeric value = higher arbitration priority** (dominant bit wins).
- The remaining bits encode the **message group**.

### 2.2 Best-arbitration strategy

1. **Safety‑critical messages occupy the lowest numeric IDs** (priority class `000`) so they win bus arbitration over everything else.
2. **Control / high‑risk messages** (e.g. window movement) occupy the next class (`001`).
3. **Advisory / environment messages** (climate, lights, trunk, horn, telemetry) occupy progressively higher classes (`010`, `011`).
4. **Groups never overlap**: each logical message owns a contiguous, non‑shared ID range, so two concurrent messages of different meaning can never be mistaken for one another by the bridge's filter.

### 2.3 Result

Because arbitration is handled natively by the CAN controller (dominant‑bit priority), a critical frame arriving simultaneously with an advisory frame is transmitted without loss — the lower‑ID (higher‑priority) frame wins and the other backs off and retries. The broker/bridge therefore never has to invent its own arbitration for safety‑critical traffic.

---

## 3. CAN ID allocation table

| CAN ID (hex, 29‑bit) | Class | Message | Payload (bytes) | Direction | MQTT counterpart |
|---|---|---|---|---|---|
| `0x180000` | `000` Critical | `BUS.ENGINE_LOCK` | `[engineOn, lockMech]` | RTR | `car/{carId}/state` |
| `0x180001` | `000` Critical | `BUS.DOOR_LOCK` | `[doorStates[8]]` | RTR | `car/{carId}/state` |
| `0x180002` | `001` High | `BUS.WINDOW_CTRL` | `[windowId, position, opcode]` | RTR + W | `car/{carId}/command/window.set` |
| `0x180003` | `010` Medium | `BUS.CLIMATE` | `[tempC, fanPct, acOn]` | RTR | `car/{carId}/state` |
| `0x180004` | `010` Medium | `BUS.LIGHTS` | `[lightsMask]` | RTR | `car/{carId}/state` |
| `0x180005` | `010` Medium | `BUS.TRUNK` | `[trunkState]` | RTR | `car/{carId}/state` |
| `0x180006` | `010` Medium | `BUS.HORN` | `[durationMsLo, durationMsHi]` | RTR | `car/{carId}/command/horn.trigger` |
| `0x180007` | `011` Low | `BUS.TELEMETRY` | `[speed, fuelPct, engineTempC]` | publish | `car/{carId}/telemetry` |

> The `0x18xxxxxx` prefix places critical/control groups in low numeric ranges; higher groups use progressively higher ranges. Exact values are agreed with the vehicle integrator and must not be reused.

> **Implementation extension (2026-12-11, F407/F746 bench build):** exactly one real CAN remote frame exists — the F746 polls `0x180007` TELEMETRY with `RTR=1, DLC=3` when the app sends the `telemetry.request` MQTT action, and the F407 answers immediately with the normal telemetry **data** frame. The 13-byte USB/UDP v2 envelope is unchanged (the gateway signals the poll as a TELEMETRY envelope with DLC 0, which the F746 translates to RTR=1 on the vehicle bus only). Every other frame in §3 remains `RTR=0` data. This is an addition to, not a reinterpretation of, §4.1's direction convention.

---

## 4. Frame structure

### 4.1 Frame fields

```text
Frame = {
  canId:    uint32,   // 29-bit extended identifier (priority in top 3 bits)
  direction: 'rx' | 'tx', // inferred from message class / RTR
  rtr:      bool,     // Remote Transmission Request (car → app) vs data frame (app → car)
  dataPage: uint8,    // 0 for all current payloads (< 8 bytes)
  data:     uint8[], // payload bytes
}
```

- **Data page** `0` is used for all current messages; no extended data‑page negotiation is required because every payload fits in 8 bytes.
- **RTR** distinguishes the two directions:
  - `RTR = true`  → car → app (telemetry, state, acks arrive as state frames).
  - `RTR = false` → app → car (command frames).

### 4.2 Control byte / opcode layout

Every control-type frame begins with a control byte so the receiver can multiplex actions without allocating new identifiers:

```text
Byte 0: opcode
  0 = READ
  1 = WRITE
  2 = WRITE_EXPECTED
  3 = CLEAR

Byte 1..: payload (message‑specific)
```

### 4.3 Per‑message payload layouts

| Message | Bytes | Layout |
|---|---|---|
| `BUS.WINDOW_CTRL` | 3 | `[windowId, position, opcode]` |
| `BUS.CLIMATE` | 3 | `[tempC, fanPct, acOn]` |
| `BUS.LIGHTS` | 1 | `[lightsMask]` |
| `BUS.TRUNK` | 1 | `[trunkState]` |
| `BUS.HORN` | 2 | `[durationMsLo, durationMsHi]` |
| `BUS.ENGINE_LOCK` | 2 | `[engineOn, lockMech]` |
| `BUS.DOOR_LOCK` | 8 | `[doorStates[8]]` |

---

## 5. Optimisation — expected windows read/write in one frame

### 5.1 Problem

Without optimisation, a window operation requires **two** CAN transactions:

1. **Read frame** → car replies with current position.
2. **Write frame** → app sends target position.

Even when the app already knows the desired position, the protocol still needed a read to arbitrate state.

### 5.2 Optimised design — single frame, opcode + expected value

`BUS.WINDOW_CTRL` (`0x180002`) is restructured into a **single frame** carrying both read and write semantics:

```text
Frame: [opcode, windowId, position, expectedPosition?]
```

| Opcode | Meaning | Frame content |
|---|---|---|
| `READ` | read current position | `[READ, windowId, position=0, expected=0]` |
| `WRITE` | write target position | `[WRITE, windowId, position, expected=0]` |
| `WRITE_EXPECTED` | write + verify expectation | `[WRITE_EXPECTED, windowId, position, expected]` |
| `CLEAR` | clear window flag | `[CLEAR, windowId, position=0, expected=0]` |

- **Optimisation**: one frame per window operation instead of separate read + write frames.
- `WRITE_EXPECTED` carries the `expected` position so the bridge/car can perform an **optimistic check** (does the actual position match the expectation before applying?) — reducing stale‑write races and eliminating a dedicated read frame.
- The `position` byte doubles as the read‑back value for `READ`, so no second frame is needed.

### 5.3 Result

- **1 frame** per window control instead of **2** (read + write) → lower bus load, lower latency, fewer ack cycles.
- Safety preserved: writes can be expectation‑verified in the same frame.

---

## 6. Cross-references

- [MQTT_CONTRACT.md](MQTT_CONTRACT.md) — MQTT topics, command lifecycle, acks.
- [TLS_SETUP.md](TLS_SETUP.md) — WSS/TLS.
- [ARCHITECTURE.md](ARCHITECTURE.md) — transport → validation → state → UI.

---

*End of CAN_IDS.md*
