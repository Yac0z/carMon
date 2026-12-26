/**
 * Pure validation helpers for broker connection settings.
 *
 * Kept free of React Native / Expo imports so they can be unit-tested in a
 * plain Node environment (see `__tests__/unit/settings.test.ts`).
 */

export type ValidationResult =
  | { ok: true; value: string }
  | { ok: false; reason: string };

/**
 * Validates and normalises an MQTT-over-WebSocket broker URL.
 *
 * Accepted: `ws://host`, `wss://host`, `ws://host:9001/mqtt`, `wss://1.2.3.4:9001/mqtt`.
 * A missing port defaults to `9001` and a missing/`/` path defaults to `/mqtt`,
 * because that is the only port/path the carMon dev broker serves. Without this
 * a saved `ws://10.0.0.5/mqtt` silently targets port 80 and never connects.
 * Rejected: empty, non-ws(s) schemes, missing host, whitespace inside the URL.
 */
export function validateBrokerUrl(input: string): ValidationResult {
  const url = input.trim();

  if (!url) return { ok: false, reason: 'Broker URL is required' };
  if (/\s/.test(url)) return { ok: false, reason: 'Broker URL cannot contain spaces' };

  const match = /^(wss?):\/\/([^/]+)(\/.*)?$/i.exec(url);
  if (!match) {
    return { ok: false, reason: 'URL must start with ws:// or wss://' };
  }

  const scheme = match[1].toLowerCase();
  const authority = match[2];

  if (!authority) return { ok: false, reason: 'URL is missing a host' };

  // authority may be host, host:port, or [ipv6]:port
  const hostPart = authority.startsWith('[')
    ? authority.slice(0, authority.indexOf(']') + 1)
    : authority.split(':')[0];

  if (!hostPart) return { ok: false, reason: 'URL is missing a host' };

  let portPart: string | undefined;
  if (authority.startsWith('[')) {
    portPart = authority.slice(authority.indexOf(']') + 1).replace(/^:/, '') || undefined;
  } else if (authority.includes(':')) {
    portPart = authority.split(':')[1];
  }

  if (portPart !== undefined && !/^\d{1,5}$/.test(portPart)) {
    return { ok: false, reason: 'Port must be a number between 1 and 65535' };
  }

  // The broker only listens on 9001 at /mqtt; a bare host/path is a user typo,
  // not a request for port 80 or the websocket root.
  const port = portPart ?? '9001';
  const path = match[3] && match[3] !== '/' ? match[3] : '/mqtt';

  return { ok: true, value: `${scheme}://${hostPart}:${port}${path}` };
}

/** True when the URL uses cleartext WebSocket (no TLS). */
export function isInsecureBrokerUrl(input: string): boolean {
  return /^ws:\/\//i.test(input.trim());
}

/** Validates the car identifier used in MQTT topics. */
export function validateCarId(input: string): ValidationResult {
  const carId = input.trim();
  if (!carId) return { ok: false, reason: 'Car ID is required' };
  // Topic segment: no wildcards, no slashes, no spaces.
  if (!/^[A-Za-z0-9._-]+$/.test(carId)) {
    return { ok: false, reason: 'Car ID may only contain letters, numbers, dot, dash or underscore' };
  }
  return { ok: true, value: carId };
}
