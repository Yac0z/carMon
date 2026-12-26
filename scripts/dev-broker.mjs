// Local dev broker + car simulator over MQTT WebSocket with TLS (WSS).
// Run:  npm run broker
// Then point the app at wss://<your-pc-ip>:9001/mqtt
//
// Publishes fake telemetry every 2s, retained state/availability, and answers
// commands on car/{carId}/command with accepted -> done (or rejected).

import { Aedes } from 'aedes';
import https from 'node:https';
import http from 'node:http';
import net from 'node:net';
import tls from 'node:tls';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import websocketStream from 'websocket-stream';

const CAR_ID = process.env.EXPO_PUBLIC_MQTT_CAR_ID || 'car-001';
const PORT = Number(process.env.MQTT_PORT || 9001);

// The simulator publishes fake telemetry/state and answers commands. Turn it
// off when the real PC gateway owns car/{id}/...:
//   node scripts/dev-broker.mjs --no-sim     (npm run broker:real)
//   MQTT_SIMULATE=0 node scripts/dev-broker.mjs
const SIMULATE = !(process.env.MQTT_SIMULATE === '0' || process.argv.includes('--no-sim'));

// Plain (unencrypted) ws:// mode. Needed for Expo Go, which ignores the
// network-security-config plugin and therefore cannot trust the self-signed
// dev certificate used by wss://. Enable with MQTT_PLAINTEXT=1 or --plaintext.
const PLAINTEXT = process.env.MQTT_PLAINTEXT === '1' || process.argv.includes('--plaintext');

const certDir = join(process.cwd(), 'scripts', 'certs');
const httpsOptions = PLAINTEXT
  ? null
  : {
      key: readFileSync(join(certDir, 'carmon-dev.key')),
      cert: readFileSync(join(certDir, 'carmon-dev.crt')),
    };

const broker = await Aedes.createBroker();
const seenCommandIds = new Set();

broker.on('publish', (packet) => {
  console.log(
    `[broker] EMIT topic=${packet.topic} qos=${packet.qos} retain=${packet.retain} payload=${packet.payload?.toString?.() ?? ''}`,
  );
});

// ---- simulated car state ----
let carState = {
  carId: CAR_ID,
  ts: Date.now(),
  engineRunning: false,
  doors: {
    frontLeft: { locked: true, closed: true, windowPosition: 0 },
    frontRight: { locked: true, closed: true, windowPosition: 0 },
    rearLeft: { locked: true, closed: true, windowPosition: 0 },
    rearRight: { locked: true, closed: true, windowPosition: 0 },
    trunk: { locked: true, closed: true },
    hood: { locked: true, closed: true },
  },
  climate: { targetTempC: 22, fanSpeed: 40, acOn: false },
  lights: { headlights: false, highBeams: false, hazards: false, interior: false },
};

function publish(topic, obj, qos = 1, retain = false) {
  console.log(`[broker] PUBLISH topic=${topic} retain=${retain} payload=${JSON.stringify(obj)}`);
  broker.publish(
    {
      topic,
      payload: Buffer.from(JSON.stringify(obj)),
      qos,
      retain,
    },
    (err) => {
      if (err) console.error('[broker] publish error', err);
    },
  );
}

function publishState() {
  carState.ts = Date.now();
  publish(`car/${CAR_ID}/state`, carState, 1, true);
}

// ---- WebSocket transport (ws:// or wss://TLS) ----
function httpHandler(req, res) {
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('CarMon dev MQTT broker (WebSocket: /mqtt)\n');
}

const server = PLAINTEXT
  ? http.createServer(httpHandler)
  : https.createServer(httpsOptions, httpHandler);

const wss = websocketStream.createServer({ server, path: '/mqtt' }, (stream) => {
  broker.handle(stream);
});
wss.on('error', (err) => console.error('[broker] ws error', err.message));

// ---- raw MQTT transport (TLS 8883 / TCP 1883) for the PC gateway ----
// Same broker and cert as the app's WSS endpoint; the gateway uses this because
// paho/mosquitto speak MQTT directly, not MQTT-over-WebSocket.
const TCP_PORT = Number(process.env.MQTT_TCP_PORT || (PLAINTEXT ? 1883 : 8883));
const mqttServer = PLAINTEXT
  ? net.createServer(broker.handle)
  : tls.createServer(httpsOptions, broker.handle);
mqttServer.on('error', (err) => console.error('[broker] mqtt tcp error', err.message));
mqttServer.listen(TCP_PORT, () => {
  console.log(
    `[dev-broker] MQTT ${PLAINTEXT ? 'TCP' : 'TLS'} listening on port ${TCP_PORT}`,
  );
});

// ---- retained availability + state on startup (simulator only) ----
if (SIMULATE) {
  publish(`car/${CAR_ID}/availability`, { carId: CAR_ID, online: true, ts: Date.now() }, 1, true);
  publishState();
} else {
  console.log(
    `[dev-broker] simulator OFF — the PC gateway must publish car/${CAR_ID}/state|telemetry|availability`,
  );
}

// ---- fake telemetry every 2s (simulator only) ----
const telemetryTimer = SIMULATE
  ? setInterval(() => {
      const telemetry = {
        carId: CAR_ID,
        ts: Date.now(),
        speed: Math.round(Math.random() * 80),
        fuelPercent: Math.round(35 + Math.random() * 45),
        batteryPercent: null,
        engineTempC: Math.round(70 + Math.random() * 35),
        cabinTempC: Math.round(18 + Math.random() * 10),
        lat: 48.8566 + Math.random() * 0.01,
        lon: 2.3522 + Math.random() * 0.01,
        odometerKm: 12000 + Math.round(Math.random() * 50),
      };
      publish(`car/${CAR_ID}/telemetry`, telemetry, 0, false);
    }, 2000)
  : null;

// ---- command handler with ack flow (simulator only) ----
if (SIMULATE) broker.subscribe(`car/${CAR_ID}/command`, (packet, done) => {
  let cmd;
  try {
    cmd = JSON.parse(packet.payload.toString());
  } catch {
    console.warn('[broker] invalid command JSON');
    done && done();
    return;
  }
  done && done();

  const ack = (status, reason) =>
    publish(
      `car/${CAR_ID}/command/ack`,
      { commandId: cmd.id, status, reason, ts: Date.now() },
      1,
      false,
    );

  if (!cmd || !cmd.id) {
    console.warn('[broker] command missing id');
    return;
  }
  if (seenCommandIds.has(cmd.id)) {
    ack('rejected', 'duplicate');
    return;
  }
  seenCommandIds.add(cmd.id);

  if (typeof cmd.expiresAt === 'number' && cmd.expiresAt < Date.now()) {
    ack('rejected', 'expired');
    return;
  }

  console.log(`[broker] command ${cmd.action} (${cmd.id})`);
  console.log(`[broker] ACK ${cmd.id} accepted`);
  ack('accepted', null);

  // Simulate processing latency, then apply + confirm.
  setTimeout(() => {
    try {
      applyCommand(cmd);
      console.log(`[broker] ACK ${cmd.id} done (applied)`);
    } catch (e) {
      ack('rejected', e instanceof Error ? e.message : 'failed');
      return;
    }
    ack('done', null);
  }, 1200);
});

function applyCommand(cmd) {
  switch (cmd.action) {
    case 'lock.set': {
      const locked = Boolean(cmd.params?.locked);
      for (const key of ['frontLeft', 'frontRight', 'rearLeft', 'rearRight', 'trunk', 'hood']) {
        carState.doors[key].locked = locked;
      }
      publishState();
      break;
    }
    case 'window.set': {
      const { window: win, position } = cmd.params ?? {};
      const door = carState.doors[win];
      if (!door || typeof position !== 'number') throw new Error('invalid window param');
      door.windowPosition = Math.max(0, Math.min(100, position));
      door.closed = door.windowPosition === 0;
      publishState();
      break;
    }
    case 'engine.start':
      carState.engineRunning = true;
      publishState();
      break;
    case 'engine.stop':
      carState.engineRunning = false;
      publishState();
      break;
    case 'climate.set': {
      const { targetTempC, fanSpeed, acOn } = cmd.params ?? {};
      if (typeof targetTempC === 'number') {
        carState.climate.targetTempC = Math.max(16, Math.min(30, Math.round(targetTempC)));
      }
      if (typeof fanSpeed === 'number') {
        carState.climate.fanSpeed = Math.max(0, Math.min(100, Math.round(fanSpeed)));
      }
      if (typeof acOn === 'boolean') carState.climate.acOn = acOn;
      publishState();
      break;
    }
    case 'lights.set': {
      const params = cmd.params ?? {};
      for (const key of ['headlights', 'highBeams', 'hazards', 'interior']) {
        if (typeof params[key] === 'boolean') carState.lights[key] = params[key];
      }
      publishState();
      break;
    }
    case 'trunk.open':
      carState.doors.trunk.closed = false;
      carState.doors.trunk.locked = false;
      publishState();
      break;
    case 'horn.trigger':
      console.log(`[broker] (sim) horn sounded for ${cmd.params?.durationMs ?? 500}ms`);
      break;
    default:
      console.log(`[broker] (sim) no state change for ${cmd.action}`);
  }
}

server.listen(PORT, () => {
  const scheme = PLAINTEXT ? 'ws' : 'wss';
  const kind = PLAINTEXT ? 'plain WS' : 'WSS/TLS';
  console.log(`[dev-broker] MQTT over WebSocket (${kind}) listening at ${scheme}://<this-pc-ip>:${PORT}/mqtt`);
  console.log(`[dev-broker] car id = ${CAR_ID} (topics: car/${CAR_ID}/...)`);
  console.log(`[dev-broker] simulator ${SIMULATE ? 'ON' : 'OFF'}`);
});

broker.on('client', (c) => console.log(`[broker] client connected: ${c?.id}`));
broker.on('clientDisconnect', (c) => console.log(`[broker] client disconnected: ${c?.id}`));
broker.on('clientError', (c, err) => console.error(`[broker] client error: ${err?.message}`));

function shutdown() {
  if (telemetryTimer) clearInterval(telemetryTimer);
  console.log('\n[dev-broker] shutting down…');
  mqttServer.close();
  server.close(() => process.exit(0));
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);


