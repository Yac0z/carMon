import mqtt, { type MqttClient } from 'mqtt';
import { generateId } from '@/lib/ids';
import { logger } from '@/lib/logger';
import { TOPICS, validate, AckSchema, AvailabilitySchema, StateSchema, TelemetrySchema } from '@/lib/schemas';
import { useCarStore } from '@/lib/store';

let client: MqttClient | null = null;
let activeUrl: string | null = null;
let activeCarId: string | null = null;

export function connectMqtt(url: string, carId: string) {
  // Same target already connected/connecting: reuse the singleton.
  if (client && activeUrl === url && activeCarId === carId) return client;

  // Target changed (Settings screen) or first call: tear down the old client.
  if (client) {
    logger.info('mqtt reconnecting with new settings', { url, carId });
    const pending = useCarStore.getState().pendingCommand;
    if (pending) useCarStore.getState().failCommand(pending.id);
    client.removeAllListeners();
    client.end(true);
    client = null;
  }

  activeUrl = url;
  activeCarId = carId;

  const store = useCarStore.getState();
  // For wss:// in React Native, TLS is handled by platform WebSocket.
  // rejectUnauthorized/ca options only work in Node.js (not Expo/RN).
  // Self-signed dev certs are trusted via the network security config plugin
  // (see plugins/withNetworkSecurityConfig.js).
  client = mqtt.connect(url, {
    clientId: `carmon-${generateId()}`,
    clean: true,
    reconnectPeriod: 3000,
    connectTimeout: 10000,
    protocolVersion: 4,
  });

  client.on('connect', () => {
    logger.info('mqtt connected', url);
    store.setStatus('online');
    client!.subscribe(
      [TOPICS.telemetry(carId), TOPICS.state(carId), TOPICS.availability(carId), TOPICS.ack(carId)],
      { qos: 1 },
      (err) => {
        if (err) logger.error('mqtt subscribe error', err);
      },
    );
  });

  client.on('reconnect', () => {
    logger.warn('mqtt reconnecting');
    store.setStatus('connecting');
  });
  client.on('offline', () => {
    logger.warn('mqtt offline');
    store.setStatus('offline');
    // No offline queue: any in-flight command can no longer be acked, so fail it.
    const pending = useCarStore.getState().pendingCommand;
    if (pending) useCarStore.getState().failCommand(pending.id);
  });
  client.on('error', (err) => logger.error('mqtt error', err));

  client.on('message', (topic, payload) => {
    try {
      const json = JSON.parse(payload.toString());
      if (topic === TOPICS.telemetry(carId)) {
        validate(TelemetrySchema, json, topic);
        store.setTelemetry(json);
        logger.info('telemetry updated', json);
      } else if (topic === TOPICS.state(carId)) {
        validate(StateSchema, json, topic);
        store.setState(json);
        logger.info('state updated', json);
      } else if (topic === TOPICS.availability(carId)) {
        validate(AvailabilitySchema, json, topic);
        store.setAvailability(json);
        logger.info('availability updated', json);
      } else if (topic === TOPICS.ack(carId)) {
        validate(AckSchema, json, topic);
        store.setAck(json);
        logger.info('ack received', json);
      }
    } catch (err) {
      logger.warn('mqtt message invalid', topic, err);
    }
  });

  return client;
}

export function publishCommand(carId: string, action: string, params: unknown): string | null {
  if (!client || !client.connected) {
    logger.warn('command dropped — not connected', action, params);
    return null;
  }
  const id = generateId();
  const cmd = { id, action, params, ts: Date.now(), expiresAt: Date.now() + 8000 };
  logger.info('command published', action, params, id);
  client.publish(TOPICS.command(carId), JSON.stringify(cmd), { qos: 1, retain: false });
  return id;
}

export function isMqttConnected(): boolean {
  return Boolean(client?.connected);
}

export function disconnectMqtt() {
  const pending = useCarStore.getState().pendingCommand;
  if (pending) useCarStore.getState().failCommand(pending.id);
  client?.removeAllListeners();
  client?.end(true);
  client = null;
  activeUrl = null;
  activeCarId = null;
}