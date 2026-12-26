# CarMon

React Native + Expo (SDK 58) mobile app that monitors and controls a car via MQTT over WebSocket.

- **MQTT broker**: Mosquitto with WebSocket listener on port 9001 (`wss://<pc-ip>:9001/mqtt`)
- **Platform**: Android only
- **State**: Zustand store, payloads validated with Zod schemas
- **Architecture**: Transport → Validation → Zustand → React Native UI (separation of concerns per prompt)
- **Design**: Dark theme first (near-black `#0A0A0F`, electric blue `#3FA9FF` accent), reserved green/amber/red for status

## Progress

See [`PROGRESS.md`](PROGRESS.md) for detailed phase log.

## Phase 1 — Foundation ✅

Project scaffolding, design tokens, MQTT schemas, test infrastructure.

## Next

Phase 2 — Simulator: Node-RED fake telemetry + command handling (delay, rejection, offline).