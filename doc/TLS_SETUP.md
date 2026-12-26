# TLS / WSS Setup Guide

## Overview

The CarMon app uses **MQTT over WebSocket (WSS)** to communicate with the broker.  
Production uses a valid TLS certificate, while development uses **self-signed certificates** that must be trusted on the device.

---

## 1. Development TLS (Self-Signed Certificates)

### 1.1 Generate Certificates

Run the certificate generator script:

```bash
cd carMon/scripts
node generate-certs.mjs
```

**Result**:  
- `carmon-dev.crt` (public certificate)  
- `carmon-dev.key` (private key)  
- `certs/` folder is created automatically.

> **Important**: The script creates the `certs/` directory inside the `scripts/` folder.  
> The broker (`dev-broker.mjs`) loads these files at runtime.

### 1.2 Configure the Broker for HTTPS/WSS

The broker (`scripts/dev-broker.mjs`) already uses HTTPS and serves WebSocket on `/mqtt`.  
No manual changes are required — just ensure the `httpsOptions` object points to the generated cert files:

```js
const httpsOptions = {
  key: readFileSync(join(certDir, 'carmon-dev.key')),
  cert: readFileSync(join(certDir, 'carmon-dev.crt')),
};
```

### 1.3 Verify the Broker is Serving WSS

Start the broker (if not already running):

```bash
npm run broker   # or: node scripts/dev-broker.mjs
```

Then test the WebSocket handshake:

```bash
curl -sk -i -N -H "Connection: Upgrade" \
  -H "Upgrade: websocket" \
  -H "Sec-WebSocket-Version: 13" \
  -H "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==" \
  https://localhost:9001/mqtt
```

You should see:

```
HTTP/1.1 101 Switching Protocols
Upgrade: websocket
Connection: Upgrade
Sec-WebSocket-Accept: <random-value>
```

If you get a `400` or `500`, check the broker logs for errors.

### 1.4 Update the App Configuration

In your `.env` file, change the MQTT URL to use **`wss://`** instead of `ws://`:

```env
# Before
EXPO_PUBLIC_MQTT_URL=ws://10.169.136.246:9001/mqtt

# After
EXPO_PUBLIC_MQTT_URL=wss://10.169.136.246:9001/mqtt
```

> **Note**: The app will attempt to connect to `wss://`. If the device does not trust the self‑signed certificate, the browser will show a security warning. On Android, the user can tap “Advanced → Proceed anyway” to continue.

---

## 2. Production TLS (Valid Certificate)

### 2.1 Certificate Requirements

- Must be **valid** (signed by a trusted CA)  
- Must include **Subject Alternative Name (SAN)** entries for the host IP or DNS name used in the app (`10.169.136.246` or a domain)  
- Must be valid for the **port 9001** (or whatever port you choose)

### 2.2 Obtain a Certificate

You can obtain a certificate from:

- Let's Encrypt (free)  
- A commercial CA (e.g., DigiCert, Sectigo)  
- Internal PKI (if your organization provides one)

### 2.3 Configure the Broker

Replace the self‑signed `httpsOptions` in `dev-broker.mjs` with your production certificate files:

```js
const httpsOptions = {
  key: readFileSync('/path/to/your/cert.key'),
  cert: readFileSync('/path/to/your/cert.crt'),
};
```

If you need a **different port** for TLS (e.g., 8443), update the `PORT` environment variable and the broker’s `listen` call.

### 2.4 Update the App Configuration

In `.env`, set the URL to the correct hostname and port:

```env
EXPO_PUBLIC_MQTT_URL=wss://10.169.136.246:9001/mqtt
```

If you move the broker to a different IP, update the IP accordingly.

### 2.5 Trust the Certificate on the Device

- **Android**: The certificate must be installed in the device’s **trusted credentials** store.  
  - For self‑signed dev certs: when the app connects, Android will show a “Security warning” dialog. Tap **Advanced → Proceed anyway**.  
  - For production certs: the certificate must be installed as a **CA** or **user** certificate via **Settings → Security → Encryption & credentials → Install a certificate**.

- **iOS**: Similar process via **Settings → General → About → Certificate Trust Settings**.

> **Tip**: During development, you can temporarily disable certificate validation in the broker (not recommended for production) by setting `rejectUnauthorized: false` in the MQTT client options. This works only in Node.js, not in React Native.

---

## 3. Common Issues & Troubleshooting

| Symptom | Likely Cause | Fix |
|---|---|---|
| `curl: (60) SSL certificate problem` | Self‑signed cert not trusted | Install the CA on the device or tap “Proceed anyway” on Android |
| `Error: connect ECONNREFUSED` | Broker not running or wrong port | Verify broker PID and port (`netstat -ano | grep 9001`) |
| `WebSocket connection failed` | Network/firewall blocking 9001 | Ensure firewall allows inbound/outbound on 9001, and both devices share the same Wi‑Fi |
| `Invalid certificate chain` | Missing intermediate CA in production cert | Ensure full chain is provided to the broker |
| `mqtt: connect ECONNREFUSED` | URL typo (`ws://` vs `wss://`) | Verify `.env` value matches broker's actual listening address |

---

## 4. FAQ

**Q: Do I need to reinstall the broker after generating new certs?**  
A: Yes. The broker reads the certificate files at startup, so restart the broker after generating new certs.

**Q: Can I use a different port for WSS?**  
A: Yes. Update `MQTT_PORT` in `.env` and the broker’s `listen(PORT, …)` call. The app URL must match.

**Q: Will the app work if the device does not trust the cert?**  
A: It will still attempt to connect, but the platform WebSocket will reject the handshake. The user must confirm the security warning on Android (or install the cert).

**Q: Do I need to change any code in the React Native app?**  
A: No. The only change is the URL scheme (`ws://` → `wss://`) in `.env`. The MQTT client already uses platform WebSocket handling, so TLS is transparent.

---

*End of TLS_SETUP.md*