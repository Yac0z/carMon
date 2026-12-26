# CarMon — Progress Log

## CAN ID Spec & Frame Optimisation ✅ (2026-11-28)

- Prepared **CAN ID specification**: 29-bit extended IDs, arbitration via priority class (`ID >> 26`, lower = higher priority), safety-critical classes allocated lowest IDs, grouped non-overlapping message ranges.
- Documented frame structure: frame fields (`canId`, `direction`, `rtr`, `dataPage`, `data`), control-byte opcode layout, per-message payload tables.
- **Optimisation applied**: `BUS.WINDOW_CTRL` now uses a single frame with opcode (`READ`/`WRITE`/`WRITE_EXPECTED`/`CLEAR`) + `windowId` + `position` + optional `expected` — replacing separate read+write frames and supporting optimistic write verification.
- Added `doc/CAN_IDS.md`; indexed in `doc/README.md`.

## Phase 1 — Foundation ✅

Completed: 2026-11-26

- Created new Expo + TypeScript project (SDK 58.1.0, React 19.3, React Native 0.88)
- Installed core deps: `mqtt`, `zustand`, `zod`, `jest-expo`, `@testing-library/react-native`
- Strict TypeScript mode (`tsconfig.json` has `strict: true`, path alias `@/* → ./src/*`)
- ESLint configured via `expo lint` — currently green (no errors)
- Design tokens defined in `src/constants/theme.ts` (near-black dark theme, electric-blue accent, green/amber/red reserved for status, 8-pt spacing scale with 48dp touch target)
- MQTT topic contract and Zod schemas in `docs/mqtt-contract.md` and `src/lib/schemas.ts`
- Command/ack payload schemas with Zod discriminated unions, typed `Telemetry`, `CarState`, `Availability`, `Ack`
- `.env.example` with MQTT_WSS_URL and MQTT_CAR_ID (no secrets)
- `src/lib/mqtt.ts` and `src/lib/store.ts` skeleton with typed event contracts — full wiring deferred to Phase 3
- Navigation scaffold: minimal `AppTabs` (NativeTabs, Home only), `RootLayout` (ThemeProvider + SafeAreaProvider)
- `src/app/index.tsx` — Home screen placeholder with dark/light themed UI
- Test infrastructure: Jest with `jest-expo` preset, moduleNameMapper for `@/` alias, 3 schema unit tests pass
- Git ignore for `node_modules`, `.env`, OS artifacts
- `app.json` updated: splash background `#0A0A0F` (cockpit dark), Android-only setup conceptually

Open risks:
- Full MQTT transport not yet wired (Phase 3: connection spike)
- No biometric/haptic handling for risky actions (Phase 6+)
- Stale-data display not yet implemented in UI
- No end-to-end integration or Maestro tests yet

Next phase: **Phase 2 — Simulator**. Will create a Node-RED flow that publishes fake telemetry and answers commands with delay/rejection/offline cases. Then prove connection on emulator before advancing.