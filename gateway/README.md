# carMon PC gateway (MQTT TLS ↔ USB CDC ↔ CAN)

This is the **real** bridge between the phone app and the STM32 boards. It replaces
the dev-broker car simulator as the publisher of `car/{carId}/...`.

```
phone app ──WSS/TLS :9001/mqtt──▶ dev broker (simulator OFF)
                                      │
                                      │ MQTT/TLS :8883
                                      ▼
                            gateway/carmon_gateway.py
                                      │ USB CDC (COMx, 0483:5740)
                                      ▼
                            STM32F746 receiver
                                      │ CAN 500 kbit/s
                                      ▼
                            STM32F407 vehicle node
```

The broker and the app still use the same TLS certificate
(`scripts/certs/carmon-dev.crt`). The gateway uses the same certificate on the
standard MQTT/TLS port `8883`; it does **not** use MQTT-over-WebSocket.

---

## 1. Install once

```powershell
cd C:\Users\Yacin\Desktop\carMon
python -m pip install -r gateway\requirements.txt
```

(`paho-mqtt` and `pyserial`; no Node native build is needed.)

---

## 2. Start the broker **without** the simulator

```powershell
cd C:\Users\Yacin\Desktop\carMon
npm run broker:real
```

Expected lines:

```
[dev-broker] MQTT over WebSocket (WSS/TLS) listening at wss://<this-pc-ip>:9001/mqtt
[dev-broker] MQTT TLS listening on port 8883
[dev-broker] simulator OFF — the PC gateway must publish car/car-001/state|telemetry|availability
```

`npm run broker` (without `:real`) keeps the old simulator and must **not** run
at the same time as the gateway, otherwise both answer commands and publish
fake state.

---

## 3. Plug the F746 USB CDC and find the port

Use the **OTG FS micro-USB** connector on the F746 (PA11/PA12), not the ST-Link
USB. Then:

```powershell
cd C:\Users\Yacin\Desktop\carMon
python gateway\carmon_gateway.py --list
```

```
Serial ports:
  COM5     USB Serial Device (COM5)          <-- STM32 F746 USB CDC
  COM6     STMicroelectronics STLink Virtual COM Port (COM6)  <-- debug console
```

The gateway auto-detects `VID 0x0483 / PID 0x5740`. If detection fails, pass
`--port COM5`.

> Close PuTTY / any serial monitor on the **USB CDC** port before starting the
> gateway (Windows allows one open handle). The ST-Link VCP debug console can
> stay open.

---

## 4. Start the gateway

```powershell
cd C:\Users\Yacin\Desktop\carMon
python gateway\carmon_gateway.py
```

Expected:

```
[..] carMon gateway starting for car-001
[..] MQTT TLS CA: ...\scripts\certs\carmon-dev.crt
[..] USB CDC open on COM5 (STM32 F746)
[..] MQTT connected mqtts://127.0.0.1:8883 as carmon-gateway-car-001-...
[..] subscribed car/car-001/command
[..] MQTT availability online=True
[..] MQTT telemetry -> car/car-001/telemetry speed=... fuel=60 temp=90C
[..] MQTT state -> car/car-001/state engine=False
```

The F407 republishes its full state at boot and every 5 s, so the first state
may take up to 5 s. Commands that need an unknown state are rejected with
`state not ready` instead of actuating with guessed values.

Useful options:

```powershell
python gateway\carmon_gateway.py --port COM5
python gateway\carmon_gateway.py --mqtt-host 127.0.0.1 --mqtt-port 8883
python gateway\carmon_gateway.py --no-tls --mqtt-port 1883   # broker:plain
```

The gateway defaults to `127.0.0.1` for MQTT, which is covered by the dev
certificate's SAN. The app keeps using `wss://10.169.136.246:9001/mqtt`.

---

## 5. App configuration (unchanged)

`C:\Users\Yacin\Desktop\carMon\.env`:

```env
EXPO_PUBLIC_MQTT_URL=wss://10.169.136.246:9001/mqtt
EXPO_PUBLIC_MQTT_CAR_ID=car-001
```

Restart Expo after editing `.env`. Phone and PC must be on the same Wi-Fi, and
Windows Firewall must allow inbound TCP 9001 (the app's WSS port). Port 8883 is
only used locally by the gateway.

---

## 6. What to verify end to end

| Step | Where | Expected |
|---|---|---|
| F746 receives CAN | ST-Link VCP, 115200 | `[CAN RX] accepted TELEMETRY 0x180007 ...` |
| F746 forwards to USB | gateway console | `MQTT telemetry -> car/car-001/telemetry speed=...` |
| App shows live data | phone | speed/fuel/temp changing every second, not random 0–80 |
| App command reaches CAN | F746 VCP | `[USB>CAN] WINDOW_CTRL ... queued` then `[CAN TX] ...` |
| F407 applies it | F407 USART2, 115200 | `[CMD] WINDOW_CTRL applied` / `[STATE] ...` |
| State returns | gateway console | `MQTT state -> ...`, `MQTT ack done -> <uuid>` |
| App UI | phone | toast success; window/lock/engine state mirrors the car |

The app's command UUID is echoed in `car/car-001/command/ack` as `commandId`.

---

## 7. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `no STM32 CDC port found` | F746 OTG micro-USB not plugged into the PC, or wrong USB connector (ST-Link instead of OTG). Run `--list`; pass `--port`. |
| No `[CAN RX]` on the F746 console | CAN transceiver is on the wrong header pins. CAN1 is **D15 = PB8 (RX)** and **D14 = PB9 (TX)** on the 32F746GDISCOVERY (the Arduino I2C pins). D0/D1 are USART6 PC6/PC7 and have no CAN function. |
| `PermissionError` opening COMx | PuTTY/serial monitor already owns the port. Close it. |
| `MQTT connection failed: [SSL: CERTIFICATE_VERIFY_FAILED]` | CA/host mismatch. The default host is `127.0.0.1` and the cert SAN must contain it. Regenerate with `$env:CARMON_CERT_IPS="10.169.136.246"; node scripts\generate-certs.mjs` and restart the broker. |
| `MQTT connection failed: Connection refused` | Broker not running, or `--mqtt-port` wrong (`8883` TLS / `1883` plaintext). |
| App shows ONLINE but no telemetry | Broker still in simulator mode, or gateway not connected to the USB port. Check for `MQTT telemetry -> ...`. |
| App command says `state not ready` | Wait for the F407's 5 s state republish, then retry. |
| App command says `offline` | USB CDC disconnected; check the gateway console. |
| App command says `stale` on a window | The F407's window position differs from the last state the gateway saw (WRITE_EXPECTED). Retry after the next state frame. |
| App command says `timeout` | The command frame reached the F746 but no confirming state frame came back. Check the F746 `[CAN TX]` and F407 `[CMD]` logs (CAN wiring/transceiver). |
| Both simulator and gateway answer | Stop `npm run broker` and use `npm run broker:real`. |

---

## 8. Notes / limits

- The F746 firmware was fixed so the USB command parser recognizes
  `00 18 00 xx` as a **13-byte v2** frame. Before that fix, every `0x1800xx`
  command was misread as an 11-byte legacy frame and rejected.
- The gateway publishes `state` only from real CAN frames; it does not invent
  values. `batteryPercent`, `cabinTempC`, `lat`, `lon` and `odometerKm` are
  `null` because the 3-byte telemetry frame cannot carry them.
- `speed` in the current F407 firmware is simulated (0, 10, … 120 km/h). The
  transport and decoding are real; the vehicle data source is the next step.
- Driving-safety interlocks (refuse unlock while moving) are not implemented in
  the gateway; the F407's `speed` is simulated, so enabling them now would make
  bench testing fail.
- The legacy `0x123` demo frames are logged and ignored; they are not published
  to carMon topics.

