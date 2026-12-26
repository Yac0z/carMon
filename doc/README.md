# CarMon Documentation

This directory contains the complete technical documentation for **carMon** — an Android-only Expo/React Native mobile app that monitors and controls a car over MQTT (WebSocket TLS).

## Project Overview

| Attribute | Value |
|---|---|
| **Platform** | Android only |
| **Framework** | Expo SDK 58 + React 19.3 + React Native 0.88 |
| **Language** | TypeScript (strict mode) |
| **Navigation** | Expo Router (NativeTabs) |
| **Transport** | MQTT over WebSocket TLS (`wss://`) |
| **State Management** | Zustand |
| **Validation** | Zod v4 |
| **Logging** | `expo-file-system` → `<document>/carmon/carmon.log` |
| **Biometrics** | `expo-local-authentication` (fingerprint / Face ID) |
| **File Sharing** | `expo-sharing` (view saved log file) |
| **Broker** | Aedes dev broker over HTTPS/WSS |

## Network

| Role | IP | Port |
|---|---|---|
| PC (dev broker + Expo server) | `10.169.136.246` | 9001 (broker), 8081 (Expo) |
| Phone (device under test) | `10.169.136.221` | Same WiFi |

MQTT endpoint: `wss://10.169.136.246:9001/mqtt`

Car id: `car-001`

## Documentation Index

| File | Description |
|---|---|
| [ARCHITECTURE.md](ARCHITECTURE.md) | System architecture, folder structure, data flow, design decisions |
| [MQTT_CONTRACT.md](MQTT_CONTRACT.md) | Topic map, Zod schemas, command lifecycle, safety rules |
| [TLS_SETUP.md](TLS_SETUP.md) | WSS/TLS configuration, self-signed certificates, broker setup |
| [BIOMETRICS.md](BIOMETRICS.md) | Biometric gate, 30s deauth timeout, "Continue Anyway" fallback |
| [LOGGING.md](LOGGING.md) | Log persistence, log format, Logs screen behavior |
| [CAN_IDS.md](CAN_IDS.md) | CAN ID allocation, arbitration strategy, frame structure, window read/write optimisation |
| [API_REFERENCE.md](API_REFERENCE.md) | Store, MQTT client, hooks, config, logger — public APIs |
| [DEVELOPMENT.md](DEVELOPMENT.md) | Running locally, dev broker, testing, EAS build |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Contribution guidelines, commit conventions |

## Feature Checklist

- [x] Android-only, English UI
- [x] MQTT over WSS/TLS
- [x] Command ack flow: `sending → accepted → done | rejected | timeout`
- [x] Stale data marked >30s
- [x] No offline command queue
- [x] Double-tap / overlap protection
- [x] Log persistence via `expo-file-system`
- [x] Biometric access gate with 30s auto-deauth
- [x] Toast feedback
- [x] Logs screen with entry tapping, file viewing, pagination

## Validation Status

| Check | Status |
|---|---|
| `npx tsc --noEmit` | ✅ Clean |
| `npx expo lint` | ✅ Clean |
| `npx jest --silent` | ✅ 23/23 tests passing |

## Getting Started

See [DEVELOPMENT.md](DEVELOPMENT.md) for setup, running the dev broker, connecting the phone, and building.
