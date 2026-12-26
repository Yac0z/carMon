# MQTT Contract

## Topic Map

| Topic | Direction | Purpose | QoS | Retain |
|---|---|---|---|---|
| `car/{carId}/telemetry` | car → app | speed, fuel/battery, temperature, location | 0 | no |
| `car/{carId}/state` | car → app | doors, windows, locks, engine | 1 | yes |
| `car/{carId}/availability` | car → app | online/offline (Last Will) | 1 | yes |
| `car/{carId}/command` | app → car | orders | 1 | never |
| `car/{carId}/command/ack` | car → app | accepted / done / rejected + reason | 1 | no |

## Broker Requirements

- **Transport**: MQTT over WebSocket (`ws://` or `wss://`) — required for MQTT.js on mobile
- **Port**: Mosquitto listener on 9001 (default for websockets)
- **TLS**: Required outside local development. Use `wss://` with valid certificate.
- **Auth**: Username/password or client certificate. Broker ACLs must limit each device to its own car's topics.
- **Retained messages**: State and availability are retained; telemetry and commands are not.
- **Last Will**: Broker must support Last Will for availability topic.

## Message Schemas

All schemas are defined in `src/lib/schemas.ts` using Zod.

### Telemetry (car → app)

```typescript
{
  carId: string;
  ts: number | string;          // epoch ms or ISO 8601
  speed: number | null;         // km/h
  fuelPercent: number | null;   // 0–100
  batteryPercent: number | null;// 0–100
  engineTempC: number | null;   // °C
  cabinTempC: number | null;    // °C
  lat: number | null;           // -90 to 90
  lon: number | null;           // -180 to 180
  odometerKm: number | null;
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
    trunk:      { locked: boolean; closed: boolean };
    hood:       { locked: boolean; closed: boolean };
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
  id: string;          // UUID
  action: "lock.set" | "window.set" | "engine.start" | "engine.stop" | "trunk.open" | "climate.set" | "lights.set" | "horn.trigger";
  params: object;      // varies by action (see below)
  ts: number | string;
  expiresAt: number;   // epoch ms; command must not be executed after this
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
| `horn.trigger` | `{ durationMs?: number }` |

### Acknowledgement (car → app)

```typescript
{
  commandId: string;   // UUID matching the command
  status: "accepted" | "done" | "rejected";
  reason: string | null;  // e.g. "vehicle moving", "expired", "invalid param"
  ts: number | string;
}
```

## Safety Rules

1. **No offline command queue**: If broker or car is offline, disable controls. Never replay old commands.
2. **Confirmation required**: Unlock, engine, trunk require biometric or hold-to-confirm.
3. **Stale data**: Display age relative to `ts`. Gray out data older than 30 seconds.
4. **Expiry**: Commands with `expiresAt` in the past must be rejected by Node-RED.
5. **Duplicate rejection**: Node-RED must reject duplicate command IDs.
6. **Parameter validation**: Node-RED must validate every parameter against the schema above.
7. **Driving safety**: Refuse unsafe actions (unlock, window movement) while vehicle is moving.