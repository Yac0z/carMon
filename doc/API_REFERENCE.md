# API Reference

This document describes the public APIs exported from `src/lib/` and `src/hooks/` that other parts of the application (and tests) depend on.

---

## 1. Config (`src/lib/config.ts`)

```typescript
export const MQTT_URL: string = process.env.EXPO_PUBLIC_MQTT_URL ?? '';
export const CAR_ID: string = process.env.EXPO_PUBLIC_MQTT_CAR_ID ?? 'car-001';
```

- **Read at bundle time** — Expo's Babel plugin inlines `EXPO_PUBLIC_*` values.
- **Do not destructure** `process.env` — it will be `undefined` at runtime.
- Values set in `.env` / `.env.example`.

### Example `.env`

```env
EXPO_PUBLIC_MQTT_URL=wss://10.169.136.246:9001/mqtt
EXPO_PUBLIC_MQTT_CAR_ID=car-001
```

---

## 2. ID Generator (`src/lib/ids.ts`)

```typescript
export function generateId(): string;
```

- Returns **RFC 4122 v4 UUID** (e.g., `"550e8400-e29b-41d4-a716-446655440000"`)
- Sets version (4) and variant (10xx) bits explicitly — required for Zod v4 `z.string().uuid()` validation
- Uses `crypto.getRandomValues` (Hermes/Node) with `Math.random` fallback
- **Test**: `__tests__/unit/ids.test.ts` (2 tests: format + version bits)

---

## 3. Logger (`src/lib/logger.ts`)

### Types

```typescript
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export type LogEntry = {
  timestamp: string;
  level: LogLevel;
  message: string;
  meta?: unknown;
};

export type ReadLogOptions = {
  fromEnd?: boolean;
  limit?: number;
  skip?: number;
  offset?: number;
};
```

### Logger Instance

```typescript
export const logger = {
  debug: (message: string, ...meta: unknown[]): void,
  info:  (message: string, ...meta: unknown[]): void,
  warn:  (message: string, ...meta: unknown[]): void,
  error: (message: string, ...meta: unknown[]): void,
};
```

### Functions

```typescript
// Parse a single log line into structured entry
export function parseLogLine(line: string): LogEntry;

// Read persisted log file
export async function readLogLines(options?: ReadLogOptions): Promise<LogEntry[]>;
```

#### `readLogLines` Options

| Option | Default | Description |
|---|---|---|
| `fromEnd` | `false` | Read from end (newest first) |
| `limit` | `all` | Max entries to return |
| `skip` | `0` | Skip N entries from end (when `fromEnd`) |
| `offset` | `0` | Start index (when reading from start) |

### Usage

```typescript
import { logger, readLogLines } from '@/lib/logger';

logger.info('mqtt connected', url);
logger.warn('stale data', { ageSec: 45 });

// In Logs screen:
const entries = await readLogLines({ fromEnd: true, limit: 25 });
```

---

## 4. MQTT Client (`src/lib/mqttClient.ts`)

```typescript
import mqtt, { type MqttClient } from 'mqtt';

let client: MqttClient | null = null;

export function connectMqtt(url: string, carId: string): MqttClient;
export function publishCommand(carId: string, action: string, params: unknown): string | null;
export function isMqttConnected(): boolean;
export function disconnectMqtt(): void;
```

### `connectMqtt(url, carId)`

- Returns singleton `MqttClient`
- Connects with:
  - `clientId: 'carmon-' + generateId()`
  - `clean: true`
  - `reconnectPeriod: 3000`
  - `connectTimeout: 10000`
  - `protocolVersion: 4` (MQTT 3.1.1)
- Subscribes to: `telemetry`, `state`, `availability`, `ack` (all QoS 1)
- Sets up `message` handler → Zod validate → `store.setX()`
- **TLS**: Uses platform WebSocket; no `rejectUnauthorized`/`ca` options in React Native

### `publishCommand(carId, action, params)`

- Returns command `id` (UUID) or `null` if not connected
- Payload:
  ```json
  {
    "id": "uuid",
    "action": "lock.set",
    "params": { "locked": true },
    "ts": 1732700000000,
    "expiresAt": 1732700008000
  }
  ```
- Published to `car/{carId}/command` (QoS 1, retain: false)

### `isMqttConnected()`

- Returns `true` if `client?.connected === true`

### `disconnectMqtt()`

- Fails any pending command
- Calls `client?.end(true)`
- Nulls singleton

---

## 5. Schemas (`src/lib/schemas.ts`)

### Exported Types

```typescript
export type Telemetry = z.infer<typeof TelemetrySchema>;
export type CarState = z.infer<typeof StateSchema>;
export type Availability = z.infer<typeof AvailabilitySchema>;
export type Command = z.infer<typeof CommandSchema>;
export type Ack = z.infer<typeof AckSchema>;
```

### Exported Schemas

```typescript
export const TelemetrySchema: z.ZodSchema<Telemetry>;
export const StateSchema: z.ZodSchema<CarState>;
export const AvailabilitySchema: z.ZodSchema<Availability>;
export const CommandSchema: z.ZodSchema<Command>;
export const AckSchema: z.ZodSchema<Ack>;
export const CommandActionSchema: z.ZodEnum<['lock.set', 'window.set', ...]>;
export const CommandParamsSchema: z.ZodDiscriminatedUnion;
```

### Topic Map

```typescript
export const TOPICS = {
  telemetry: (carId: string) => `car/${carId}/telemetry`,
  state: (carId: string) => `car/${carId}/state`,
  availability: (carId: string) => `car/${carId}/availability`,
  command: (carId: string) => `car/${carId}/command`,
  ack: (carId: string) => `car/${carId}/command/ack`,
} as const;
```

### Validation Helper

```typescript
export function validate<T>(schema: z.ZodSchema<T>, payload: unknown, topic: string): T;
```

- Calls `schema.safeParse(payload)`
- On failure: logs warning + throws `ZodError`
- On success: returns typed `T`

---

## 6. Store (`src/lib/store.ts`)

### Types

```typescript
export type CarStatus = 'online' | 'offline' | 'connecting';
export type CommandStatus = 'idle' | 'sending' | 'accepted' | 'done' | 'rejected' | 'timeout';

export interface PendingCommand {
  id: string;
  action: string;
  successLabel: string;
  tag?: string;         // 'lock' | 'unlock' | etc.
  params?: unknown;
  status: CommandStatus;
}
```

### Store Interface

```typescript
export const useCarStore = create<CarDataState>(...);

interface CarDataState {
  // State
  status: CarStatus;
  telemetry: Telemetry | null;
  state: CarState | null;
  availability: Availability | null;
  lastAck: Ack | null;
  lastUpdateTs: number | null;
  lastUpdateAgeMs: number;
  pendingCommand: PendingCommand | null;

  // Mutators
  setStatus: (status: CarStatus) => void;
  setTelemetry: (raw: unknown) => void;
  setState: (raw: unknown) => void;
  setAvailability: (raw: unknown) => void;
  setAck: (raw: unknown) => void;
  startCommand: (cmd: { id: string; action: string; successLabel: string; tag?: string; params?: unknown }) => void;
  failCommand: (id: string) => void;
  applyLockChange: (locked: boolean) => void;
}
```

### Selectors (Usage in Components)

```typescript
// Subscribe to single values (prevents unnecessary re-renders)
const status = useCarStore((s) => s.status);
const telemetry = useCarStore((s) => s.telemetry);
const state = useCarStore((s) => s.state);
const pending = useCarStore((s) => s.pendingCommand);
const isBusy = useCarStore((s) => s.pendingCommand?.status === 'sending' || s.pendingCommand?.status === 'accepted');

// Or use the hook (see hooks/useCommand.ts)
```

### Command Lifecycle

```typescript
// Called by useCommand.send()
startCommand({ id, action, successLabel, tag, params })
  → sets pendingCommand = { ..., status: 'sending' }
  → arms 8s timeout timer

// Called by MQTT ack handler
setAck(rawAck)
  → validates AckSchema
  → if status === 'accepted' AND pending.status === 'sending':
      pending.status = 'accepted'
  → if status === 'done' AND pending in ['sending', 'accepted']:
      clear timer
      pending.status = 'done'
      if action === 'lock.set': applyLockChange(params.locked)
      toast.success(successLabel)
  → if status === 'rejected':
      clear timer
      pending.status = 'rejected'
      toast.error(reason || 'Command rejected by car')

// Called by timeout timer
failCommand(id)
  → if pending.id === id AND status in ['sending', 'accepted']:
      clear timer
      pending.status = 'timeout'
      toast.error('No response from the car')
```

### `applyLockChange(locked)`

- Immediately mirrors lock outcome into cached `state.doors.*.locked`
- Used when `ack: done` arrives — faster than waiting for next state topic update

---

## 7. Hooks

### `useCommand` (`src/hooks/useCommand.ts`)

```typescript
import { useCommand } from '@/hooks/useCommand';

const { send, pending, isBusy } = useCommand(carId);
```

| Return | Type | Description |
|---|---|---|
| `send` | `(action: string, params: unknown, successLabel: string, tag?: string) => void` | Publishes command, starts lifecycle |
| `pending` | `PendingCommand \| null` | Current pending command (for UI spinner) |
| `isBusy` | `boolean` | `true` when status is `sending` or `accepted` |

### `useMqtt` (`src/hooks/useMqtt.ts`)

```typescript
import { useMqtt } from '@/hooks/useMqtt';

const { connect, disconnect, isConnected } = useMqtt();
```

| Return | Type | Description |
|---|---|---|
| `connect` | `() => MqttClient` | Calls `connectMqtt(MQTT_URL, CAR_ID)` |
| `disconnect` | `() => void` | Calls `disconnectMqtt()` |
| `isConnected` | `boolean` | `isMqttConnected()` |

---

## 8. Toast (`src/lib/toast.ts`)

```typescript
export const toast = {
  success: (message: string) => void,
  error: (message: string) => void,
  info: (message: string) => void,
};
```

- Uses a simple in-memory toast queue (no external dependency)
- Rendered by `<ToastContainer />` in root layout
- **Not persisted** — only for session feedback

---

## 9. Theme (`src/constants/theme.ts`)

```typescript
export const Colors = { light: {...}, dark: {...} } as const;
export const Fonts = { sans, serif, rounded, mono }; // platform-specific
export const Spacing = { half:2, one:4, two:8, three:16, four:24, five:32, six:64, touch:48 } as const;
export const Radius = { sm:8, md:12, lg:20, pill:999 } as const;
export const BottomTabInset = Platform.select({ ios: 50, android: 80 }) ?? 0;
```

### Usage

```typescript
import { Colors, Spacing, Radius } from '@/constants/theme';

// In StyleSheet.create:
container: {
  backgroundColor: Colors.dark.background,
  padding: Spacing.four,
  borderRadius: Radius.md,
}
```

---

## 10. Navigation (`src/app/_layout.tsx`)

Expo Router with NativeTabs:

```tsx
import { Tabs, Stack } from 'expo-router';

export default function RootLayout() {
  return (
    <Stack>
      <Stack.Screen name="(auth)" options={{ presentation: 'modal' }} />
      <Tabs screenOptions={{ ... }}>
        <Tabs.Screen name="index" options={{ title: 'Home' }} />
        <Tabs.Screen name="logs" options={{ title: 'Logs' }} />
      </Tabs>
    </Stack>
  );
}
```

### Screens

| Route | File | Tab |
|---|---|---|
| `/` | `src/app/index.tsx` | Home |
| `/logs` | `src/app/logs.tsx` | Logs |

---

*End of API_REFERENCE.md*