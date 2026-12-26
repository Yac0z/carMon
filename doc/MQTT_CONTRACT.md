# MQTT Contract

## Topic Map

| Topic | Direction | Purpose | QoS | Retain |
|---|---|---|---|---|
| `car/{carId}/telemetry` | car → app | speed, fuel/battery, temperature, location | 0 | no |
| `car/{carId}/state` | car → app | doors, windows, locks, engine | 1 | yes |
| `car/{carId}/availability` | car → app | online/offline (Last Will) | 1 | yes |
| `car/{carId}/command` | app → car | orders | 1 | **never** |
| `car/{carId}/command/ack` | car → app | accepted / done / rejected + reason | 1 | no |

**Default car id**: `car-001` (from `EXPO_PUBLIC_MQTT_CAR_ID`)

---

## Zod Schemas (`src/lib/schemas.ts`)

### Telemetry (car → app)

```typescript
{
  carId: string;          // min length 1
  ts: number | string;    // epoch ms OR ISO 8601
  speed: number | null;   // km/h, >= 0
  fuelPercent: number | null;   // 0–100
  batteryPercent: number | null;// 0–100
  engineTempC: number | null;   // °C
  cabinTempC: number | null;    // °C
  lat: number | null;           // -90 to 90
  lon: number | null;           // -180 to 180
  odometerKm: number | null;    // >= 0
}
```

### State (car → app)

```typescript
{
  carId: string;
  ts: number | string;
  engineRunning: boolean;
  doors: {
    frontLeft:  { locked: boolean; closed: boolean; windowPosition: number | null }; // 0–100
    frontRight: { locked: boolean; closed: boolean; windowPosition: number | null };
    rearLeft:   { locked: boolean; closed: boolean; windowPosition: number | null };
    rearRight:  { locked: boolean; closed: boolean; windowPosition: number | null };
    trunk:      { locked: boolean; closed: boolean };  // no window
    hood:       { locked: boolean; closed: boolean };  // no window
  };
  climate: { targetTempC: number | null; fanSpeed: number | null; acOn: boolean | null } | null;
  lights:  { headlights: boolean; highBeams: boolean; hazards: boolean; interior: boolean } | null;
}
```

### Availability (car → app)

```typescript
{
  carId: string;
  online: boolean;
  ts: number | string;
}
```

### Command (app → car)

```typescript
{
  id: string;         // RFC 4122 v4 UUID (e.g. "550e8400-e29b-41d4-a716-446655440000")
  action: "lock.set" | "window.set" | "engine.start" | "engine.stop"
        | "trunk.open" | "climate.set" | "lights.set" | "horn.trigger"
        | "telemetry.request";
  params: object;     // varies by action (see below)
  ts: number | string;
  expiresAt: number;  // epoch ms; command must not be executed after this
}
```

#### Command Params by Action

| Action | Params |
|---|---|
| `lock.set` | `{ locked: boolean }` |
| `window.set` | `{ window: "frontLeft" \| "frontRight" \| "rearLeft" \| "rearRight", position: 0–100 }` |
| `engine.start` | `{}` |
| `engine.stop` | `{}` |
| `trunk.open` | `{}` |
| `climate.set` | `{ targetTempC: 16–30, fanSpeed: 0–100, acOn: boolean }` |
| `lights.set` | `{ headlights?: boolean, highBeams?: boolean, hazards?: boolean, interior?: boolean }` |
| `horn.trigger` | `{ durationMs?: number }` (positive int, optional) |
| `telemetry.request` | `{}` — extension (2026-12-11): asks the car for a fresh telemetry frame now (CAN RTR poll on the vehicle bus, see `CAN_IDS.md` §3 note); confirmed by the next `telemetry` publish, then `done` |

### Acknowledgement (car → app)

```typescript
{
  commandId: string;        // UUID matching the command
  status: "accepted" | "done" | "rejected";
  reason: string | null;    // e.g. "vehicle moving", "expired", "invalid param"
  ts: number | string;
}
```

---

## Command Lifecycle (State Machine)

```
App                    Car                    UI State
──────────────────────────────────────────────────────────
publishCommand()
  └─▶ topic: command
                          │
                          ▼
                    validate params
                    check expiry
                    check duplicate
                          │
              ┌───────────┼───────────┐
              ▼                       ▼
        reject (bad)           accept (good)
              │                       │
              ▼                       ▼
        ack: rejected          ack: accepted
        UI: toast error        UI: "Car accepted — applying…"
              │                       │
              │                 apply after delay
              │                       │
              │                       ▼
              │                  ack: done
              │                  UI: toast success + mirror lock
              │
              └─── 8s timeout (no ack)
                   UI: "No response from the car"

```

### Monotonic Transitions

The store enforces monotonic transitions — a late or duplicate ack can never regress a finished command:

| From \ To | sending | accepted | done | rejected | timeout |
|---|---|---|---|---|---|
| **sending** | — | ✅ accepted | ✅ done | ✅ rejected | ✅ timeout |
| **accepted** | ❌ ignored | — | ✅ done | ✅ rejected | ✅ timeout |
| **done** | ❌ ignored | ❌ ignored | — | ❌ ignored | ❌ ignored |
| **rejected** | ❌ ignored | ❌ ignored | ❌ ignored | — | ❌ ignored |
| **timeout** | ❌ ignored | ❌ ignored | ❌ ignored | ❌ ignored | — |

---

## Dev Broker Behavior (`scripts/dev-broker.mjs`)

The simulator broker on port 9001 (HTTPS/WSS):

1. **Telemetry**: Publishes random data every 2s on `car/{carId}/telemetry` (QoS 0)
2. **State**: Publishes current state on connect + after every command (retained)
3. **Availability**: Publishes `{online: true}` on startup (retained)
4. **Command handling**:
   - Rejects if `expiresAt` < now → `ack: rejected, reason: "expired"`
   - Rejects if `id` already seen → `ack: rejected, reason: "duplicate"`
   - Otherwise: `ack: accepted` → 1200ms delay → `applyCommand()` → `ack: done`
5. **Commands applied**: `lock.set`, `window.set`, `engine.start/stop`

---

## Safety Rules

| # | Rule | Implementation |
|---|---|---|
| 1 | **No offline command queue** | `offline` handler in `mqttClient.ts` calls `store.failCommand()` for any pending command |
| 2 | **Confirmation required** | Biometric gate on Home; hold-to-confirm planned for risky actions |
| 3 | **Stale data** | UI checks `lastUpdateTs` age; >30s → amber "Stale · last update Ns ago" |
| 4 | **Expiry** | Command `expiresAt` = `Date.now() + 8000`; broker rejects if past |
| 5 | **Duplicate rejection** | Broker tracks seen command IDs in `Set` |
| 6 | **Parameter validation** | Zod discriminated union per action; broker also validates |
| 7 | **Driving safety** | Planned: refuse unlock/window while speed > 0 (broker-side check) |
| 8 | **Double-tap protection** | Synchronous `isBusy` guard in store; `pendingCommand` blocks concurrent sends |

---

## TLS / Transport

- **Production**: `wss://` with valid CA-signed certificate
- **Development**: `wss://` with self-signed certs (see [TLS_SETUP.md](TLS_SETUP.md))
- **React Native note**: `rejectUnauthorized` / `ca` options do NOT work in RN (platform WebSocket handles TLS). For self-signed dev certs, install the CA on the device or accept the cert prompt.

---

## Message Validation Flow

```
MQTT message received
  │
  ▼
JSON.parse(payload)
  │
  ▼
Zod schema.safeParse()
  │
  ├── FAIL → logger.warn("mqtt message invalid") → DROP (do not enter store)
  │
  └── SUCCESS → store.setTelemetry/setState/setAvailability/setAck
                   │
                   ▼
                 React components re-render
```

Invalid payloads are **logged and dropped** — they never reach the UI or affect command state.