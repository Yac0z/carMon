# Logging System

## Overview

CarMon uses a **leveled, file-persisted logger** that writes to both console and a plain-text log file on the device.

- **Log file location**: `<document>/carmon/carmon.log`  
- **Library**: `expo-file-system` (Directory + File API)  
- **Levels**: `debug`, `info`, `warn`, `error`  
- **Format**: `2026-11-27T12:34:56.789Z [INFO] message {meta}`

---

## Log Entry Structure

Each line in the log file follows:

```
2026-11-27T12:34:56.789Z [INFO] mqtt connected wss://10.169.136.246:9001/mqtt
2026-11-27T12:34:57.123Z [DEBUG] command published lock.set { locked: true } 550e8400-e29b-41d4-a716-446655440000
2026-11-27T12:34:58.345Z [WARN] mqtt message invalid car/car-001/state { fieldErrors: [...] }
```

### Components

| Part | Description |
|---|---|
| `2026-11-27T12:34:56.789Z` | ISO 8601 UTC timestamp (`new Date().toISOString()`) |
| `[INFO]` | Level: `DEBUG`, `INFO`, `WARN`, `ERROR` |
| `message` | Human-readable message (first argument to logger) |
| `{meta}` | Optional JSON metadata (additional arguments stringified) |

---

## Logger API (`src/lib/logger.ts`)

```typescript
// Leveled logging (meta is optional, any number of arguments)
logger.debug('debug message', { key: 'value' });
logger.info('info message', 'extra', 'data');
logger.warn('warning message', { error: 'details' });
logger.error('error message', new Error('failed'));

// Reading logs
import { readLogLines, type LogEntry, type ReadLogOptions } from '@/lib/logger';

const options: ReadLogOptions = {
  fromEnd: true,    // read from the end (newest first)
  limit: 25,        // max entries
  skip: 0,          // skip N entries from end
  // OR
  offset: 0,        // start from beginning
  limit: 50,
};

const entries: LogEntry[] = await readLogLines(options);
```

### LogEntry Type

```typescript
type LogLevel = 'debug' | 'info' | 'warn' | 'error';

type LogEntry = {
  timestamp: string;   // ISO 8601 string
  level: LogLevel;     // 'debug' | 'info' | 'warn' | 'error'
  message: string;     // message text
  meta?: unknown;      // parsed JSON if message ended with JSON, else undefined
};
```

### Parsing Function

```typescript
import { parseLogLine, type LogEntry } from '@/lib/logger';

const line = '2026-11-27T12:34:56.789Z [INFO] command published lock.set { locked: true } 550e...';
const entry: LogEntry = parseLogLine(line);
// entry = {
//   timestamp: '2026-11-27T12:34:56.789Z',
//   level: 'info',
//   message: 'command published lock.set { locked: true } 550e...',
//   meta: { locked: true }
// }
```

---

## Persistence Behavior

### Writing (Best-Effort)

- Every `logger.xxx()` call appends a line to the file
- **Never throws** — write failures are caught silently
- Creates `<document>/carmon/` directory if missing
- Uses `expo-file-system` `Directory` + `File` (not `FileSystem` legacy API)

### File Location

| Platform | Path |
|---|---|
| Android | `/data/user/0/host.exp.exponent/files/carmon/carmon.log` |
| iOS | `/var/mobile/Containers/Data/Application/<UUID>/Documents/carmon/carmon.log` |
| Expo Go | Inside app sandbox (accessible via `expo-sharing`) |

### Accessing the File

1. **In-app**: Logs screen → "VIEW SAVED FILE" → `expo-sharing.shareAsync(file.uri, { mimeType: 'text/plain' })`
2. **ADB** (Android): `adb pull /data/user/0/host.exp.exponent/files/carmon/carmon.log`
3. **Xcode** (iOS): Devices window → Download container

---

## Logs Screen (`src/app/logs.tsx`)

### Features

| Feature | Description |
|---|---|
| Newest-first list | Entries rendered in reverse order (latest at top) |
| Divider | 1px line between each entry |
| Tap entry | Modal detail card with full message + parsed meta |
| Level badge | Colored by level (debug=gray, info=blue, warn=amber, error=red) |
| "VIEW SAVED FILE" | Shares the log file via system share sheet |
| "Load earlier entries" | Pagination (25 entries per page) |
| Pull-to-refresh | Reloads latest 25 entries |
| Auto-scroll to top | Keeps newest entry visible after reload |

### Entry Rendering

Each entry shows:
- **Time** (HH:MM:SS from timestamp)
- **Level badge** (uppercase, colored)
- **Message** (monospace, 2 lines max)
- **Meta** (if present, JSON stringified, 2 lines max)

### Detail Modal

Tapping an entry opens a full-screen modal with:
- Level badge (large)
- Full timestamp
- Full message
- Parsed meta as key-value rows (monospace values)

---

## Integration Points

| Module | Log Calls |
|---|---|
| `mqttClient.ts` | `info` (connect, subs), `warn` (reconnect, offline), `error` (errors, invalid payloads), `info` (command published, ack received) |
| `store.ts` | `info` (status changes, telemetry, state, ack transitions), `warn` (stale acks, invalid state), `error` (ack validation fail) |
| `useCommand.ts` | `info` (command sent), `info` (pending command) |
| `index.tsx` | `info` (auth success/fail), `warn` (auth errors) |
| `logger.ts` | Internal `emit` wraps all levels |

### Example Log Flow (Lock Command)

```
2026-11-27T12:34:56.100Z [INFO] command published lock.set { locked: true } a1b2c3d4...
2026-11-27T12:34:56.105Z [INFO] command sent { id: 'a1b2c3d4...', action: 'lock.set', successLabel: 'Car locked', tag: 'lock', params: { locked: true } }
2026-11-27T12:34:56.300Z [INFO] ack received { commandId: 'a1b2c3d4...', status: 'accepted', reason: null, ts: '2026-11-27T12:34:56.300Z' }
2026-11-27T12:34:56.301Z [INFO] pending → accepted a1b2c3d4...
2026-11-27T12:34:57.500Z [INFO] ack received { commandId: 'a1b2c3d4...', status: 'done', reason: null, ts: '2026-11-27T12:34:57.500Z' }
2026-11-27T12:34:57.501Z [INFO] pending → done a1b2c3d4...
```

---

## Log Rotation / Retention

Currently **no automatic rotation**. The log file grows until:
- User clears app data
- App is uninstalled
- Manual deletion via ADB/file access

### Future: Simple Rotation

Add to `logger.ts`:

```typescript
async function persist(line: string): Promise<void> {
  try {
    const logDir = new Directory(Paths.document, 'carmon');
    logDir.create({ idempotent: true });
    const file = new File(logDir, 'carmon.log');
    const existing = file.exists ? await file.text() : '';
    const lines = existing.split('\n').filter(l => l.length > 0);
    // Keep last 1000 lines only
    const combined = [...lines.slice(-1000), line].join('\n') + '\n';
    await file.write(combined);
  } catch { /* best-effort */ }
}
```

---

## Testing the Logger

```bash
# Run app, trigger some commands, then:
# On device via adb (if debug build):
adb shell cat /data/user/0/host.exp.exponent/files/carmon/carmon.log

# Or use the Logs screen in the app itself
```

---

*End of LOGGING.md*