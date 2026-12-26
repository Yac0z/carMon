# Biometric Authentication

## Overview

CarMon uses **fingerprint / Face ID** as the access gate to the Home screen (cockpit).  
The gate runs every time the Home screen gains focus (first launch, screen switch, or app resume from background).

### Biometric Behavior

| Scenario | Result |
|---|---|
| Device has fingerprint sensor & user enrolled | Authenticate via `expo-local-authentication` |
| Device has sensor but **no** enrollment | "No fingerprint enrolled" → tap **Continue Anyway** |
| Device has **no** sensor | "No fingerprint sensor" → tap **Continue Anyway** |
| User taps **Unlock** | `authenticateAsync()` prompt shown |
| Authentication succeeds | 30s deauth timer starts → cockpit loads |
| Authentication fails | `authError` displayed; tap **Unlock** to retry |
| 30s expires without touch | Auto-deauth → lock screen shown |
| App goes to background → resume | Re-authentication required |

---

## 30-Second Deauthentication Timeout

### How It Works

1. Timer starts **after** successful authentication (fingerprint or "Continue Anyway")
2. Timer **resets** on **any** touch interaction (`onTouchStart` on the main screen)
3. If **30s elapse without activity**, user is auto-deauthenticated and returned to the lock screen
4. Timer cleanup on component unmount

### Configuration

```typescript
const DEAUTH_TIMEOUT_MS = 30_000;  // 30 seconds
```

Stored in `src/app/index.tsx`:
- `authTimerRef` — module-scoped `useRef` pointing to the timeout handle
- `resetAuthTimer()` — clears current timeout + sets new 30s one
- `deauthenticate()` — sets `authed = false`, returns to lock screen
- `onAppTouch` — wrapped on the main `<View style={styles.screen} onTouchStart={onAppTouch}>`

### Touch Interaction Points

Touch resets the timer anywhere on the cockpit:

- Stat cards (fuel, battery, engine, cabin)
- Hero section (lock state + metrics)
- Live telemetry grid
- Control buttons (Lock, Unlock)
- Any visible UI element

> **Note**: The lock screen itself does **not** reset the timer — only interactions after authentication.

### Reset Conditions

| Event | Timer Action |
|---|---|
| App starts / lock screen shown | ❌ Starts fresh |
| Successful fingerprint auth | ✅ Starts 30s |
| "Continue Anyway" tapped | ✅ Starts 30s |
| User touches cockpit UI | ✅ Resets to 30s |
| 30s expires (no touch) | ❌ Auto-deauth to lock screen |
| App goes to background | ❌ Timer paused (not resumed on foreground) |
| App resumes from background | ❌ Re-auth required (existing behavior) |
| Component unmounts | ✅ Timer cleared |

---

## Fingerprint / Face ID Gate States

### Before Authentication

| `bioStatus` | UI Shown |
|---|---|
| `checking` | "Checking for fingerprint sensor…" |
| `unavailable` | "No fingerprint sensor found on this device." |
| `not-enrolled` | "No fingerprint enrolled on this device." |
| `available` | "Place your finger on the sensor to access vehicle controls." |

The user taps **Unlock** → `authenticateAsync({ promptMessage: 'Authenticate to access car controls' })` is shown.

### After Authentication

- `authed = true` → cockpit loads
- 30s timer starts
- `bioStatus` remains `available` (user is already authenticated until timer expires)
- Touch anywhere resets the timer

### After Authentication Failure

- `authError = 'Authentication failed — try again'`
- Error text shown below the prompt
- User can tap **Unlock** to retry

### Device Without Biometrics

If the device has no fingerprint/Face ID hardware:

- `hasHardwareAsync()` returns `false`
- `bioStatus = 'unavailable'`
- `setAuthed(true)` is called — user bypasses to cockpit
- A **Continue Anyway** button is shown
- The 30s timer starts when Continue Anyway is tapped
- User can still use all controls; biometric gate is simply skipped

---

## Android Config (`app.json`)

The `expo-local-authentication` plugin requires native config:

```json
{
  "expo": {
    "plugins": [
      "expo-router",
      ["expo-splash-screen", { "backgroundColor": "#0A0A0F", "image": "./assets/images/splash-icon.png", "imageWidth": 76 }],
      "expo-sharing",
      ["expo-local-authentication", { "faceID": "Authenticate to access car controls" }]
    ]
  }
}
```

### Native Permission (AndroidManifest)

The plugin declares `USE_BIOMETRIC` permission automatically. However, if you see the gate not triggering on Android:

1. Run `npx expo prebuild` to regenerate native code
2. Build a development build: `npx expo run:android` or `npx eas-cli build --profile development --platform android`
3. Install the build on the device

### iOS Config

- The `faceID` key above maps to the **LocalAuthentication** context.
- iOS shows the standard Touch ID / Face ID prompt.
- No additional config needed beyond the plugin.

---

## Manual Test Steps

1. **On a device with biometrics**:  
   - Lock the app (home button or background)  
   - Bring the app back to foreground  
   - Home screen should show the fingerprint prompt  
   - Place finger → authentication succeeds → cockpit loads → 30s timer starts  
   - Don't touch anything → after 30s → lock screen returns  
   - Touch anywhere → re-authenticate (or Continue Anyway)

2. **On a device without biometrics**:  
   - Lock screen shows "No fingerprint sensor" + **Continue Anyway**  
   - Tap Continue Anyway → cockpit loads → 30s timer starts  
   - Same timeout behavior applies

3. **Test edge cases**:  
   - Home button → app switcher → resume → gate triggers again  
   - Multitasking → app in background 45s → resume → gate triggers (timer not preserved)  
   - Simultaneous touches → timer resets each time

---

*End of BIOMETRICS.md*