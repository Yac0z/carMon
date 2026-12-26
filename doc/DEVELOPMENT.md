# Development Guide

## Prerequisites

| Tool | Version |
|---|---|
| Node.js | >=20 (LTS) |
| npm / bun | Bun available (`bun.lock` present) |
| Java / Android SDK | For Android builds |
| Xcode | For iOS (not supported in this project) |
| Expo CLI | `npx expo start` |
| EAS CLI | For production builds |
| Git | Version control |
| OpenCode / VS Code | IDE recommended |

## 1. Project Setup (Fresh Clone)

```bash
# 1. Install dependencies
bun install          # or: npm install

# 2. Copy env template
cp .env.example .env
# Edit .env with your IP / port

# 3. Generate self-signed dev certs (optional, for TLS testing)
node scripts/generate-certs.mjs

# 4. Generate broker
npm run broker       # or: node scripts/dev-broker.mjs

# 5. Start Expo
npx expo start       # dev server on http://localhost:8081

# 6. Reload phone (Expo Go):
#    - Shake device → Reload
#    - Or: press 'r' in the Expo terminal
```

## 2. Running the Dev Broker

```bash
# Start broker in background
node scripts/dev-broker.mjs > broker.out 2>&1 &

# Or via npm script
npm run broker       # runs in foreground (press Ctrl+C to stop)
```

### Expected Broker Output

```
[dev-broker] MQTT over WebSocket (WSS/TLS) listening at wss://<this-pc-ip>:9001/mqtt
[dev-broker] car id = car-001 (topics: car/car-001/...)
[broker] PUBLISH topic=car/car-001/telemetry retain=false payload=...
[broker] ACK <command-id> accepted
[broker] ACK <command-id> done (applied)
```

### Verify Broker is Listening

```bash
netstat -ano | Select-String -Pattern ":9001"
# Should show PID matching the broker process
```

### Stopping the Broker

```bash
# Find PID
tasklist | findstr dev-broker

# Kill it
taskkill /F /PID <pid>
```

## 3. Connecting the Phone

| Requirement | Details |
|---|---|
| **Network** | Both phone and PC must be on the **same Wi-Fi** |
| **IP** | PC: `10.169.136.246` (broker + Expo) <br> Phone: `10.169.136.221` (device under test) |
| **MQTT URL** | `wss://10.169.136.246:9001/mqtt` (from `.env`) |
| **Expo Go** | Install from App Store / Play Store; use same account/dev client |

### Steps

1. Start the dev broker: `npm run broker`
2. Start Expo: `npx expo start`
3. Open Expo Go on the phone
4. Scan the QR code shown in the Expo terminal
5. Press **Reload** (shake device or `r` in terminal) to pick up latest code
6. The app will show the biometric lock screen

## 4. Building for Android (Development Build)

Since `expo-local-authentication` is a config plugin, a **development build** is required. Expo Go alone won't trigger the biometric gate.

### Option A: Local Build (recommended for dev)

```bash
npx expo prebuild      # generates ios/ android/ native code
npx expo run:android   # builds + installs on connected device
```

### Option B: EAS Build

```bash
eas login              # if not already logged in
eas build --profile development --platform android
# Then install the .apk on the device
```

### Post-Build Steps

After installing the development build:

1. Open the app → biometric gate appears
2. Use fingerprint / "Continue Anyway"
3. 30s deauth timer works
4. Lock/unlock controls work with ack flow

## 5. TLS / WSS Configuration

### Generate Self-Signed Certs

```bash
node scripts/generate-certs.mjs
# → scripts/certs/carmon-dev.crt + carmon-dev.key
```

### Start Broker with HTTPS

```bash
npm run broker
# → Listens on wss://<pc-ip>:9001/mqtt
```

### App Configuration

The MQTT URL is already set in `.env`:

```env
EXPO_PUBLIC_MQTT_URL=wss://10.169.136.246:9001/mqtt
```

### Platform Notes

- **React Native**: TLS handled by native WebSocket; no `rejectUnauthorized`/`ca` options
- **Android**: On first connect, if the cert is not trusted, a security warning appears. Tap **Advanced → Proceed anyway**.
- **iOS**: Similar warning; certificate may need to be installed in Settings.

## 6. Debug / Logging

### Console Logs

The MQTT client and store log with prefixes:

```
[mqtt] → cmd lock.set
[mqtt] ← ack accepted
[mqtt] ← state { locked: true }
[store] pending → accepted
```

### Persisted Log File

- Location: `<document>/carmon/carmon.log`
- Access via: Logs screen → "VIEW SAVED FILE"
- Or via `adb pull` on Android

### Example Inspection

```bash
adb shell cat /data/user/0/host.exp.exponent/files/carmon/carmon.log
```

## 7. Testing

### Unit Tests

```bash
npx jest --silent    # runs all 14 tests (3 suites)
```

Test suites:

| File | Tests |
|---|---|
| `__tests__/unit/ids.test.ts` | 2 |
| `__tests__/unit/command-flow.test.ts` | 8 |
| `__tests__/unit/` (misc) | 4 |

### Test Coverage

| Area | Tests |
|---|---|
| UUID generation (format + v4 bits) | ✅ |
| Command lifecycle: send → accepted → done | ✅ |
| Command lifecycle: rejected, timeout, duplicate | ✅ |
| Stale ack handling | ✅ |
| Monotonic transitions | ✅ |
| Race conditions (double-tap guard) | ✅ |

### Manual Checklist

| Scenario | How to Test |
|---|---|
| MQTT connection | Open app → status pill shows ONLINE |
| Command ack flow | Lock/unlock → toast + hero mirror + stored state |
| Stale data (>30s) | Wait 35s without touching → age label turns amber |
| Biometric gate | Home → background → resume → prompt appears |
| 30s deauth timer | Auth → wait 35s → auto-return to lock screen |
| Logs screen | Tap entries → detail modal → VIEW SAVED FILE |
| Concurrent commands | Send two lock commands quickly → second should be blocked |

## 8. Common Issues

| Problem | Cause | Fix |
|---|---|---|
| "MQTT connection failed" | Wrong IP in `.env` | Verify `EXPO_PUBLIC_MQTT_URL` matches PC IP + port 9001 |
| Biometric gate not on Android | No development build installed | Run `npx expo run:android` or `eas build --profile development` |
| "No responses from car" | Broker not running, or TLS handshake failed | Restart broker; ensure certs exist; check Android security warning |
| Commands drop when offline | No offline queue | App shows disabled controls; pending command fails on `offline` event |
| Logs screen empty | No log entries yet | Use the app; commands + state + telemetry all generate logs |
| `z.string().uuid()` validation fails | Non-RFC-4122 UUID generated | `generateId()` in `ids.ts` sets version/variant bits ✅ |
| Expo Go won't reload | Metro bundler stale cache | Shake → Reload; or `Ctrl+C` + restart `npx expo start` |
| Port 9001 already in use | Another process on 9001 | `kill <pid>` or change `MQTT_PORT` env var |
| `curl: SSL cert issue` | Self-signed cert not trusted | Install cert or "Proceed anyway" on Android |

## 9. Environment Variables

| Variable | Default | Description |
|---|---|---|
| `EXPO_PUBLIC_MQTT_URL` | `ws://10.169.136.246:9001/mqtt` (example) | MQTT endpoint URL — use `wss://` for TLS |
| `EXPO_PUBLIC_MQTT_CAR_ID` | `car-001` | Car identifier; also appears in topic prefixes |

## 10. Project Roadmap

| Phase | Focus |
|---|---|
| **Phase 1 — Foundation** ✅ | Scaffolding, strict TS, design tokens, MQTT schemas, store, mqttClient, tests |
| **Phase 2 — Simulator** | Node-RED flow with fake telemetry + command delay/rejection/offline |
| **Phase 3 — Connection Spike** | Real phone connect/subscribe/publish+ack on emulator |
| **Phase 4 — Core Vertical Slice** | Lock/unlock + full ack flow + basic UI |
| **Phase 5 — Test Gate** | Unit + integration + 1 E2E test + manual checklist |
| **Phase 6 — Design Polish** | UI refinements, accessibility, WCAG AA |
| **Phase 7 — Later Features** | Climate, trunk, lights, location map, history, multiple cars |
| **Phase 8 — Hardening & Release** | Security review, build instructions, final README |

## 11. Scripts Reference

| Script | Command | Description |
|---|---|---|
| `npm run broker` | `node scripts/dev-broker.mjs` | Start dev broker HTTPS/WSS |
| `node scripts/generate-certs.mjs` | Generate self-signed TLS certs |
| `npx expo start` | Start Expo dev server |
| `npx expo start --android` | Start + open Android emulator |
| `npx expo run:android` | Build + install development APK |
| `eas build --profile development --platform android` | EAS cloud build |
| `npx tsc --noEmit` | Type-check |
| `npx expo lint` | Lint |
| `npx jest --silent` | Run unit tests |
| `npm test` | Alias for jest |

---

*End of DEVELOPMENT.md*