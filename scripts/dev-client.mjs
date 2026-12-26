// Smoke-test client for the dev broker: connects, reads telemetry, sends a
// lock.set command, and waits for the ack. Run: node scripts/dev-client.mjs
import mqtt from 'mqtt';

const CAR_ID = process.env.EXPO_PUBLIC_MQTT_CAR_ID || 'car-001';
const url = process.env.MQTT_TEST_URL || 'ws://localhost:9001/mqtt';

const client = mqtt.connect(url, { reconnectPeriod: 0, connectTimeout: 5000 });

client.on('connect', () => {
  console.log('[client] connected');
  client.subscribe(
    [
      `car/${CAR_ID}/telemetry`,
      `car/${CAR_ID}/state`,
      `car/${CAR_ID}/availability`,
      `car/${CAR_ID}/command/ack`,
    ],
    { qos: 1 },
  );
  setTimeout(() => {
    const cmd = {
      id: 'test-cmd-1',
      action: 'lock.set',
      params: { locked: false },
      ts: Date.now(),
      expiresAt: Date.now() + 5000,
    };
    client.publish(`car/${CAR_ID}/command`, JSON.stringify(cmd), { qos: 1 });
    console.log('[client] published lock.set');
  }, 1000);
});

let gotTelemetry = false;
client.on('message', (topic, payload) => {
  const msg = payload.toString();
  if (topic.endsWith('/telemetry') && !gotTelemetry) {
    gotTelemetry = true;
    console.log('[client] telemetry:', msg.slice(0, 140));
  } else if (topic.endsWith('/command/ack')) {
    console.log('[client] ack:', msg);
    client.end(true, () => process.exit(0));
  }
});

setTimeout(() => {
  console.error('[client] timeout');
  process.exit(1);
}, 9000);