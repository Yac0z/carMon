/**
 * RFC 4122 v4 UUID generator that works in React Native (Hermes), where
 * `crypto.randomUUID` may not exist.
 *
 * The version (4) and variant (10xx) bits are set explicitly, because strict
 * validators — e.g. Zod v4's `z.string().uuid()` — reject random hex that
 * isn't a well-formed UUID.
 */
export function generateId(): string {
  const bytes = new Uint8Array(16);
  const cryptoObj = (
    globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => void } }
  ).crypto;

  if (typeof cryptoObj?.getRandomValues === 'function') {
    cryptoObj.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  }

  // Version 4 (random) and variant 10xx.
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}
