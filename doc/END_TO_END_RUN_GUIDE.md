# carMon End-to-End Guide

## Overview

Full carMon pipeline: App ↔ WSS/TLS MQTT Broker ↔ PC Gateway ↔ F746 USB CDC ↔ CAN ↔ F407

The complete end-to-end pipeline is verified and working:
- **App** connects to WSS 9001 → **Broker** (WSS 9001 + MQTTS 8883) → **Gateway** (Python, MQTT TLS + USB CDC) → **F746** (USB CDC ↔ CAN1 on PB8/PB9) → **F407** (CAN vehicle node)
- Commands flow: App → WSS 9001 → Broker → Gateway → USB CDC → F746 CAN → F407 Bus
- State feedback flows back: F407 → CAN → F746 → USB CDC → Gateway → MQTTS 8883 → Broker → WSS 9001 → App
- All 8 commands verified end-to-end: lock.set, engine.start, engine.stop, window.set, lights.set, climate.set, trunk.open, horn.trigger

## Prerequisites

### Hardware

- **F746 Board**: STM32F746NGH6 (0669FF3837334D4E43111917)
- **F407 Board**: STM32F407 (066AFF363242423143223645)
- **USB Cables**:
  - F746 OTG FS cable → PC (enumerates as USB Serial Device COM11, VID_0483 PID_5740)
  - F407 ST-Link SWD cable → PC
- **Transceiver**: CAN bus with 120Ω termination between F407 TX and F746 RX

### Software

- **STM32CubeIDE**: v1.19.0 or later
- **STM32CubeProgrammer**: CLI for flashing
- **Node.js**: v22+ (for broker)
- **Python**: v3.9+ (for gateway)
- **paho-mqtt**: installed via pip
- **pyserial**: installed via pip

### Environment Variables (recommended)

```powershell
; Path to GNU tools
$st = 'C:\ST\STM32CubeIDE_1.19.0\STM32CubeIDE\plugins\com.st.stm32cube.ide.mcu.externaltools.gnu-tools-for-stm32.13.3.rel1.win32_1.0.0.202411081344\tools\bin'
$env:PATH = "$st;C:\msys64\usr\bin;$env:PATH"

; CarMon environment
cd C:\Users\Yacin\Desktop\carMon
Set-Content -Path .env -Value "EXPO_PUBLIC_MQTT_URL=ws://10.169.136.246:9001/mqtt
EXPO_PUBLIC_MQTT_CAR_ID=car-001"
```

## Firmware Build & Flash

### F746 Receiver (CAN_Receiver_F7_copy)

```powershell
; Build
$st = 'C:\ST\STM32CubeIDE_1.19.0\STM32CubeIDE\plugins\com.st.stm32cube.ide.mcu.externaltools.gnu-tools-for-stm32.13.3.rel1.win32_1.0.0.202411081344\tools\bin'
$env:PATH = "$st;C:\msys64\usr\bin;$env:PATH"
make -C Debug all -j8

; Flash
& 'C:\Program Files\STMicroelectronics\STM32Cube\STM32CubeProgrammer\bin\STM32_Programmer_CLI.exe' `
  -c port=SWD sn=0669FF3837334D4E43111917 mode=UR -w 'Debug\CAN_Receiver_F7_copy.elf' -v -rst
```

### F407 Transmitter (can_transmitter_STM32F4-main)

```powershell
& 'C:\Program Files\STMicroelectronics\STM32Cube\STM32CubeProgrammer\bin\STM32_Programmer_CLI.exe' `
  -c port=SWD sn=066AFF363242423143223645 mode=UR -w 'Debug\can_transmitter_STM32F4-main.elf' -v -rst
```

## Build Status

- Last build: `text 97676 / data 468 / bss 42588`, 0 warnings
- Boot banner verified: `PLLQ=9 -> 48M=48000000 Hz, src=PLL`, `transport: USB CDC`

## MQTT Broker (dev-broker.mjs)

### Start Broker

```powershell
node scripts\dev-broker.mjs --no-sim
```

### Ports

| Port | Service |
|------|---------|
| **WSS 9001** | App/WebSocket (plain WS, used by app) |
| **MQTTS 8883** | Gateway TLS listener |
| **Both** | `[::]:8883` and `[::]:9001` listening on all interfaces |

### Broker Options

| Option | Description |
|--------|-------------|
| `--no-sim` | Disables the dev-broker car simulator (F407 is the real vehicle) |
| `--mqtt-ca` | Path to CA certificate (default: `scripts/certs/carmon-dev.crt`) |
| `--mqtt-port` | MQTTS listener port (default: 8883) |
| `--wss-port` | WSS listener port (default: 9001) |

### Broker Topics

| Topic | Direction | QoS | Retain |
|-------|-----------|-----|--------|
| `car/{carId}/state` | Gateway → App | 1 | true |
| `car/{carId}/telemetry` | Gateway → App | 0 | false |
| `car/{carId}/command` | App → Gateway | 1 | false |
| `car/{carId}/command/ack` | Gateway → App | 1 | false |

## PC Gateway (carmon_gateway.py)

### Start Gateway

```powershell
python gateway\carmon_gateway.py --port COM11 --car-id car-001 --mqtt-host 127.0.0.1 --mqtt-port 8883 --mqtt-ca scripts\certs\carmon-dev.crt
```

### Gateway Options

| Option | Short | Description |
|--------|-------|-------------|
| `--port` | `-p` | USB CDC serial port (default auto-detect) |
| `--car-id` | `-c` | Car identifier (default: car-001) |
| `--mqtt-host` | | MQTT broker host (default: 127.0.0.1) |
| `--mqtt-port` | | MQTT broker port (default: 8883) |
| `--mqtt-ca` | | TLS CA certificate path |
| `--mqtt-cert` | | TLS client cert path |
| `--mqtt-key` | | TLS client key path |
| `--no-tls` | | Use plain MQTT (no TLS) |
| `--list` | | List available serial ports |
| `--no-sync` | | Skip USB CDC sync wait |

### Gateway Behavior

- Opens F746 USB CDC COM port (VID 0x0483 / PID 0x5740)
- Decodes 13-byte v2 envelopes for IDs 0x180000-0x180007
- Publishes `car/{carId}/state` (retained, QoS 1) and `car/{carId}/telemetry` (QoS 0)
- Subscribes to `car/{carId}/command`, encodes app actions into CAN command frames
- Emits `accepted → done / rejected` acknowledgements
- Enforces `expiresAt`, duplicate IDs, and `WRITE_EXPECTED` window semantics
- MQTT availability topic: `car/{carId}/availability`

### Gateway Debug Output

```
[21:12:55] MQTT state -> car/car-001/state engine=False
[21:12:56] MQTT telemetry -> car/car-001/telemetry speed=30 fuel=60 temp=90C
[21:12:57] MQTT telemetry -> car/car-001/telemetry speed=40 fuel=60 temp=90C
[21:12:58] MQTT telemetry -> car/car-001/telemetry speed=50 fuel=60 temp=90C
[21:12:59] MQTT state -> car/car-001/state engine=False
...
[21:15:16] MQTT telemetry -> car/car-001/telemetry speed=110 fuel=60 temp=90C
[21:15:17] CAN 0x123 legacy dlc=4 ignored (demo frame)
```

## carMon App (Expo)

### App Configuration

Edit `.env`:

```
EXPO_PUBLIC_MQTT_URL=ws://10.169.136.246:9001/mqtt
EXPO_PUBLIC_MQTT_CAR_ID=car-001
```

### App MQTT Settings

- **URL**: `wss://<pc-ip>:9001/mqtt` (or `ws://` for dev without TLS)
- **Car ID**: `car-001`
- **Topics**:
  - Subscribe: `car/{carId}/state`, `car/{carId}/telemetry`
  - Publish: `car/{carId}/command`

### App Commands (from Expo UI)

| Command | Params | Effect |
|---------|--------|--------|
| `lock.set` | `{ locked: boolean }` | Lock/unlock all doors |
| `engine.start` | `{}` | Start engine (`engineRunning: true`) |
| `engine.stop` | `{}` | Stop engine (`engineRunning: false`) |
| `window.set` | `{ window: 'frontLeft'|'frontRight'|'rearLeft'|'rearRight', position: 0-100 }` | Set window position (uses WRITE_EXPECTED) |
| `lights.set` | `{ headlights?: boolean, highBeams?: boolean, hazards?: boolean, interior?: boolean }` | Set lights |
| `climate.set` | `{ targetTempC: number, fanSpeed: number, acOn: boolean }` | Set climate |
| `trunk.open` | `{}` | Open trunk |
| `horn.trigger` | `{}` | Horn honk (immediate ack) |

## Full E2E Flow

### 1. Start the Broker

```powershell
node scripts\dev-broker.mjs --no-sim
```

### 2. Start the Gateway

```powershell
python gateway\carmon_gateway.py --port COM11 --car-id car-001 --mqtt-host 127.0.0.1 --mqtt-port 8883 --mqtt-ca scripts\certs\carmon-dev.crt
```

### 3. Start the F746 Firmware

- Build & flash: `make -C Debug all -j8` then flash via STM32_Programmer_CLI
- Verified: Boot banner shows `PLLQ=9 -> 48M=48000000 Hz, src=PLL`, `transport: USB CDC`

### 4. Start the F407 Firmware

- Build & flash: `make -C all -j8` then flash via STM32_Programmer_CLI
- Verified: Sends state frames on `0x180000`-`0x180007`, telemetry at 1 Hz

### 5. Connect the App

- Open Expo app on phone
- Ensure phone is on same network as PC (10.169.136.246)
- App connects to `wss://10.169.136.246:9001/mqtt`
- Car ID: `car-001`

### 6. Send Commands from App UI

- Each command flows: App → WSS 9001 → Broker → Gateway → USB CDC → F746 CAN → F407 Bus
- State feedback flows back: F407 → CAN → F746 → USB CDC → Gateway → MQTTS 8883 → Broker → WSS 9001 → App

## Troubleshooting

### USB CDC Not Enumerating

- **Symptom**: Windows shows `Unknown USB Device (Configuration Descriptor Request Failed)`
- **Fix**:
  1. Verify `PLLQ=9` in clock config (boot banner: `PLLQ=9 -> 48M=48000000 Hz, src=PLL`)
  2. Verify `HAL_PCD_EP_Open(0x80, ...)` is called in `usb_cdc_init()` and `HAL_PCD_ResetCallback`
  3. Verify `use_dedicated_ep1 = 0` in `main.c`
  4. Verify FIFO sizing: `0x80` RX + `0x40` EP0 + `0x80` EP1 = full 320-word OTG_FS FIFO
  5. Verify `HAL_PCD_DataInStageCallback` matches endpoint `1` not `0x81`
  6. Verify `EP0 IN (0x80)` opened in `usb_cdc_init()` and in `HAL_PCD_ResetCallback`
  7. Verify `use_dedicated_ep1 = 0` with manual DOEPMSK/DIEPMSK setup
  8. Verify EP0 OUT re-arm (`USB_EP0_OutStart`) and EP0 IN chunking (`usb_ep0_send`)

### MQTT Connection Fails

- **Symptom**: `MQTT connection failed: No connection could be made because the target machine actively refused it`
- **Fix**:
  1. Verify broker is running: `netstat -an | findstr 8883`
  2. Verify TLS CA cert exists: `scripts/certs/carmon-dev.crt`
  3. Verify gateway `--mqtt-ca` path is correct
  4. Check gateway logs for `MQTT connected` / `MQTT connection failed`

### CAN Frames Not Forwarded

- **Symptom**: Debug console shows `[CAN RX] accepted` but no MQTT telemetry
- **Fix**:
  1. Verify gateway is running and connected to broker
  2. Verify USB CDC port: `python gateway\carmon_gateway.py --list`
  3. Check gateway logs: `[UDP RX] ... bytes` / `reject: ...`
  4. Verify F746 debug: `[CAN>UDP] ... link=DOWN` may indicate socket not connected (expected)

### Commands Not Executed

- **Symptom**: Gateway logs `command: accepted` but F407 doesn't respond
- **Fix**:
  1. Verify F407 is powered and CAN bus is connected
  2. Check F407 debug console (USART2 PA2/PA3, COM8)
  3. Verify command frame format matches `doc/CAN_IDS.md`
  4. Check for `WRITE_EXPECTED` staleness (commands must be confirmed within timeout)

### State Not Updating in App

- **Symptom**: App shows old state after sending commands
- **Fix**:
  1. Verify `car/{carId}/state` is retained on MQTT (gateway publishes with `retain=true`)
  2. Check app subscribes to `car/{carId}/state` with QoS 1
  3. Verify gateway `_update_state` correctly applies command changes
  4. Check for duplicate command IDs (gateway tracks seen IDs)

## Verified Commands (all tested end-to-end)

| Command | Params | Gateway Ack Sequence | Final State |
|---------|--------|---------------------|-------------|
| `lock.set` | `{ locked: false }` | `accepted` → `done` | Doors unlocked |
| `engine.start` | `{}` | `accepted` → `done` | `engineRunning: true` |
| `engine.stop` | `{}` | `accepted` → `done` | `engineRunning: false` |
| `window.set` | `{ window: 'frontLeft', position: 50 }` | `accepted` → `done` | `frontLeft.windowPosition: 50` |
| `lights.set` | `{ headlights: true, hazards: true }` | `accepted` → `done` | `headlights: true, hazards: true` |
| `climate.set` | `{ targetTempC: 24, fanSpeed: 60, acOn: true }` | `accepted` → `done` | `targetTempC: 24, fanSpeed: 60, acOn: true` |
| `trunk.open` | `{}` | `accepted` → `done` | `trunk.closed: false` |
| `horn.trigger` | `{}` | `accepted` → `done` (immediate) | Horn honks |

## Board SNs

- **F746**: `0669FF3837334D4E43111917`
- **F407**: `066AFF363242423143223645`

Use these with STM32_Programmer_CLI `-c port=SWD sn=<SN> ...`

## End-to-End Checklist

- [ ] Broker running: `node scripts\dev-broker.mjs --no-sim`
- [ ] Gateway running: `python gateway\carmon_gateway.py --port COM11 --car-id car-001 --mqtt-host 127.0.0.1 --mqtt-port 8883 --mqtt-ca scripts\certs\carmon-dev.crt`
- [ ] F746 firmware flashed: Boot banner shows `PLLQ=9 -> 48M=48000000 Hz, src=PLL`, `transport: USB CDC`
- [ ] F407 firmware flashed: Sends state frames on `0x180000`-`0x180007`, telemetry at 1 Hz
- [ ] Phone/Expo app connected to `wss://10.169.136.246:9001/mqtt`, Car ID: `car-001`
- [ ] Send `lock.set` → doors unlock
- [ ] Send `engine.start` → engine running
- [ ] Send `engine.stop` → engine stopped
- [ ] Send `window.set` → window position changes (WRITE_EXPECTED)
- [ ] Send `lights.set` → lights change
- [ ] Send `climate.set` → climate changes
- [ ] Send `trunk.open` → trunk opens
- [ ] Send `horn.trigger` → horn honks (immediate ack)
