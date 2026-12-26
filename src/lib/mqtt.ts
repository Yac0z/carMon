/**
 * MQTT client configuration and transport event types.
 * Full client instantiation is wired in the connection-spike phase; this file
 * defines the typed contract the transport layer implements.
 */

import type { Ack, Availability, CarState, Telemetry } from '@/lib/schemas';

export type MqttConfig = {
  /** WebSocket URL, e.g. wss://192.168.1.100:9001/mqtt */
  wssUrl: string;
  /** Unique identifier for this car instance */
  carId: string;
  /** Optional: MQTT username if broker requires auth */
  username?: string;
  /** Optional: MQTT password if broker requires auth */
  password?: string;
  /** Optional: clientId override */
  clientId?: string;
};

/** Events emitted by the transport layer. */
export type MqttEvents = {
  onConnect: () => void;
  onDisconnect: () => void;
  onOffline: () => void;
  onTelemetry: (payload: Telemetry) => void;
  onState: (payload: CarState) => void;
  onAvailability: (payload: Availability) => void;
  onAck: (payload: Ack) => void;
};