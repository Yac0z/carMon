# Architecture

## High-Level Data Flow

```
┌─────────────────────────────────────────────────────────────────────────┐
│                         carMon (Expo / React Native)                    │
├─────────────────────────────────────────────────────────────────────────┤
│  ┌──────────────┐     ┌──────────────┐     ┌──────────────┐           │
│  │  Transport   │────▶│  Validation  │────▶│    State     │           │
│  │  (MQTT.js)   │     │  (Zod v4)    │     │  (Zustand)   │           │
│  └──────────────┘     └──────────────┘     └──────┬───────┘           │
│                                                    │                    │
│                                                    ▼                    │
│                                            ┌──────────────┐           │
│                                            │  React UI    │           │
│                                            │ (Screens)    │           │
│                                            └──────────────┘           │
└─────────────────────────────────────────────────────────────────────────┘
                              ▲
                              │ wss://
                              ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                    Dev Broker (Aedes + HTTPS/WSS)                       │
│  car/{carId}/telemetry    car/{carId}/state    car/{carId}/availability │
│  car/{carId}/command ───▶ car/{carId}/command/ack                       │
└─────────────────────────────────────────────────────────────────────────┘
```

**Key principle**: Separation of concerns — transport → validation → state → UI. Each layer is testable and replaceable independently.

---

## Folder Structure

```
carMon/
├── .claude/                    # Claude Code config (if any)
├── .expo/                      # Expo generated artifacts
├── .vscode/                    # VS Code settings
├── assets/                     # Images, icons, splash
├── doc/                        # THIS DIRECTORY — project documentation
├── scripts/                    # Node.js scripts (dev broker, cert gen)
│   ├── dev-broker.mjs          # Aedes MQTT broker over HTTPS/WSS
│   ├── generate-certs.mjs      # Self-signed TLS cert generator
│   └── certs/                  # Generated certs (gitignored)
├── src/
│   ├── app/                    # Expo Router screens (file-based routing)
│   │   ├── index.tsx           # Home screen (biometric gate + cockpit)
│   │   ├── logs.tsx            # Logs screen (entries, detail, file sharing)
│   │   ├── _layout.tsx         # Root layout (theme, providers, tabs)
│   │   └── (tabs)/             # Tab navigation (if expanded)
│   ├── components/             # Reusable UI components
│   ├── constants/
│   │   └── theme.ts            # Design tokens (colors, spacing, radius, fonts)
│   ├── hooks/
│   │   ├── useCommand.ts       # Command sender with ack lifecycle
│   │   └── useMqtt.ts          # MQTT connection lifecycle hook
│   ├── lib/
│   │   ├── config.ts           # Runtime config (EXPO_PUBLIC_* env)
│   │   ├── ids.ts              # RFC 4122 v4 UUID generator
│   │   ├── logger.ts           # Leveled logger + file persistence
│   │   ├── mqttClient.ts       # MQTT.js client (singleton)
│   │   ├── schemas.ts          # Zod schemas for all MQTT payloads
│   │   ├── store.ts            # Zustand store (car data + command lifecycle)
│   │   └── toast.ts            # Toast notifications
│   ├── ui/                     # Shared UI primitives
│   └── utils/                  # Misc utilities
├── __tests__/                  # Unit tests
│   ├── unit/
│   │   ├── command-flow.test.ts  # Command lifecycle / race tests
│   │   └── ids.test.ts           # UUID format / version bits tests
│   └── e2e/                    # E2E tests (future)
├── .env                        # Local env (gitignored)
├── .env.example                # Template for env vars
├── app.json                    # Expo config (plugins, schemes, etc.)
├── package.json
├── tsconfig.json
├── README.md
├── PROGRESS.md
└── AGENTS.md
```

---

## Design Decisions

| Area | Decision | Rationale |
|---|---|---|
| **Navigation** | Expo Router (NativeTabs) | File-based, type-safe, React Compiler compatible |
| **State** | Zustand | Lightweight, non-React, works outside components |
| **Validation** | Zod v4 | Runtime + compile-time types, discriminated unions |
| **MQTT** | MQTT.js over WebSocket | Only viable transport for React Native; no raw TCP |
| **TLS** | `wss://` + self-signed certs | Home network; valid certs for prod |
| **Command lifecycle** | ACK-driven in store | Monotonic state, no React effect race conditions |
| **Timers** | Module-scoped Map | Survives unmount, id-keyed prevents cross-talk |
| **Logging** | File + console | Persisted to `<document>/carmon/carmon.log` |
| **Biometrics** | `expo-local-authentication` | Native fingerprint/Face ID; plugin for Android perms |
| **UI Theme** | Dark-first | Cockpit aesthetic; green/amber/red reserved for status |
| **Testing** | Jest + RTL | Unit tests for schemas, command flow, IDs |

---

## Core Modules

### 1. MQTT Transport (`src/lib/mqttClient.ts`)
- Singleton `MqttClient` from `mqtt` package
- Connects to `wss://` URL from env
- Subscribes to: telemetry, state, availability, ack (QoS 1)
- On message: `JSON.parse` → Zod `validate()` → `store.setX()`
- Publishes commands with UUID + `expiresAt` (8s TTL)
- **TLS**: Platform WebSocket handles TLS; no `rejectUnauthorized`/`ca` options in RN

### 2. Zod Schemas (`src/lib/schemas.ts`)
All payloads validated before entering store:

| Schema | Purpose |
|---|---|
| `TelemetrySchema` | Car → app: speed, fuel, temps, GPS |
| `StateSchema` | Car → app: doors, windows, locks, engine |
| `AvailabilitySchema` | Car → app: online/offline (Last Will) |
| `CommandSchema` | App → car: id, action, params, ts, expiresAt |
| `AckSchema` | Car → app: commandId, status (accepted/done/rejected), reason |

Discriminated unions for command params by action type.

### 3. Zustand Store (`src/lib/store.ts`)
Single source of truth for UI:

```typescript
interface CarDataState {
  status: 'online' | 'offline' | 'connecting';
  telemetry: Telemetry | null;
  state: CarState | null;
  availability: Availability | null;
  lastAck: Ack | null;
  lastUpdateTs: number | null;
  lastUpdateAgeMs: number;
  pendingCommand: PendingCommand | null;

  setStatus, setTelemetry, setState, setAvailability, setAck
  startCommand, failCommand, applyLockChange
}
```

**Command lifecycle** (monotonic transitions only):

```
sending ──▶ accepted ──▶ done
   │                         ▲
   └──────────▶ rejected ────┘
   │
   └──────────▶ timeout
```

- Timers at module scope (Map keyed by command ID)
- Late/duplicate acks ignored if command already finished
- `applyLockChange` mirrors lock outcome into cached state immediately

### 4. Command Hook (`src/hooks/useCommand.ts`)
```typescript
const { send, pending, isBusy } = useCommand(CAR_ID);

send('lock.set', { locked: true }, 'Car locked', 'lock');
```

- Generates UUID, calls `mqttClient.publishCommand`
- Starts store command lifecycle via `store.startCommand`
- Returns `pending` for UI spinner, `isBusy` for disabled state

### 5. Logger (`src/lib/logger.ts`)
- Levels: `debug` | `info` | `warn` | `error`
- Format: `2026-11-27T12:34:56.789Z [INFO] message {meta}`
- Persisted to `<document>/carmon/carmon.log` via `expo-file-system`
- `parseLogLine()` for structured reading
- `readLogLines()` with pagination (from-end, skip, limit)

### 6. Biometric Gate (`src/app/index.tsx`)
- Runs on every Home screen focus + app foreground
- States: `checking` → `available` | `unavailable` | `not-enrolled`
- 30s inactivity timeout (`onTouchStart` on screen resets timer)
- "Continue Anyway" fallback for no hardware / no enrollment
- Auto-deauth returns to lock screen

---

## UI Design System (`src/constants/theme.ts`)

| Token | Dark | Light |
|---|---|---|
| `text` | `#F2F3F5` | `#0A0A0F` |
| `textSecondary` | `#9AA0AB` | `#5A5F6B` |
| `background` | `#0A0A0F` | `#F5F6F8` |
| `backgroundElement` | `#16171C` | `#FFFFFF` |
| `accent` | `#3FA9FF` | `#0A84FF` |
| `accentText` | `#04121F` | `#FFFFFF` |
| `statusOnline` | `#34C759` | `#1E9E57` |
| `statusWarning` | `#FFAE40` | `#C77700` |
| `statusDanger` | `#FF4D4F` | `#D02B2B` |
| `border` | `#2A2C33` | `#D9DCE1` |

**Spacing**: 8pt scale (`half:2`, `one:4`, `two:8`, `three:16`, `four:24`, `five:32`, `six:64`, `touch:48`)

**Radius**: `sm:8`, `md:12`, `lg:20`, `pill:999`

---

## Screens

### Home (`src/app/index.tsx`)
1. **Lock screen** (biometric gate) — before auth
2. **Cockpit** — after auth:
   - Header: brand + connection pill (ONLINE/CONNECTING/OFFLINE)
   - Updated timestamp (stale warning >30s)
   - Hero: lock state (icon + label + sub) + speed/odometer
   - Live Telemetry: 4 stat cards (fuel, battery, engine, cabin)
   - Controls: Lock / Unlock buttons (disabled when offline/busy)

### Logs (`src/app/logs.tsx`)
- Newest-first list with divider between entries
- Tap entry → modal detail card with parsed meta
- "VIEW SAVED FILE" → `expo-sharing` share the log file
- "Load earlier entries" pagination (25/page)
- Pull-to-refresh

---

## Safety & Security

| Rule | Implementation |
|---|---|
| No offline queue | `offline` handler fails pending command |
| Command expiry | `expiresAt` (8s) validated by broker |
| Duplicate rejection | Broker tracks seen command IDs |
| Stale data | UI shows age; grayed out >30s |
| Confirmation | Biometric gate + hold-to-confirm (future) |
| TLS required | `wss://` in production; self-signed for dev |
| No secrets in repo | `.env` gitignored; `EXPO_PUBLIC_*` only |

---

## React Compiler & Expo SDK 58

- React Compiler enabled in `app.json` (`experiments.reactCompiler: true`)
- Strict TypeScript (`tsconfig.json`: `strict: true`, `exactOptionalPropertyTypes: true`, path alias `@/*`)
- ESLint via `expo lint` (expo config)