// Headless trace: connects to the dev broker like the app does, sends lock then
// unlock, and timestamps every ack / state message. Run: node scripts/trace.mjs
import mqtt from 'mqtt';
import { randomUUID } from 'node:crypto';

const CAR_ID = 'car-001';
const URL = process.env.MQTT_URL || 'ws://localhost:9001/mqtt';
const t0 = Date.now();
const log = (...a) => console.log(`+${String(Date.now() - t0).padStart(5)}ms`, ...a);

const client = mqtt.connect(URL, { clientId: `trace-${randomUUID()}`, reconnectPeriod: 0 });

const send = (locked) => {
  const id = randomUUID();
  const cmd = {
    id,
    action: 'lock.set',
    params: { locked },
    ts: Date.now(),
    expiresAt: Date.now() + 8000,
  };
  log(`→ publish lock.set locked=${locked} id=${id}`);
  client.publish(`car/${CAR_ID}/command`, JSON.stringify(cmd), { qos: 1 });
  return id;
};

client.on('connect', () => {
  log('connected');
  client.subscribe(
    [`car/${CAR_ID}/state`, `car/${CAR_ID}/availability`, `car/${CAR_ID}/command/ack`],
    { qos: 1 },
    (err) => {
      log('subscribed', err ? `ERR ${err.message}` : 'ok');
      // Probe: direct publish to state should also be delivered.
      const probe = {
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
        climate: null,
        lights: null,
      };
      console.log('[TRACE] → probe publish to state');
      client.publish(`car/${CAR_ID}/state`, Buffer.from(JSON.stringify(probe)), { qos: 1 });
      send(true);
      setTimeout(() => send(false), 1500);
    },
  );
});

client.on('message', (topic, payload) => {
  const json = JSON.parse(payload.toString());
  console.log(`[MSG] topic=${topic} ${JSON.stringify(json)}`);
  if (topic.endsWith('/command/ack')) {
    log(`← ack status=${json.status} id=${json.commandId} reason=${json.reason}`);
  } else if (topic.endsWith('/state')) {
    const doors = json.doors;
    const allLocked = ['frontLeft', 'frontRight', 'rearLeft', 'rearRight', 'trunk', 'hood'].every(
      (k) => doors[k].locked,
    );
    log(`← state allLocked=${allLocked} ts=${json.ts}`);
  } else if (topic.endsWith('/availability')) {
    log(`← availability online=${json.online}`);
  }
});

client.on('close', () => log('CLOSED'));
client.on('offline', () => log('OFFLINE'));
client.on('reconnect', () => log('RECONNECT'));

client.on('error', (e) => log('ERROR', e.message));

setTimeout(() => {
  log('trace done');
  client.end(true, () => process.exit(0));
}, 5000);
