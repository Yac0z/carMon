import {
  isInsecureBrokerUrl,
  validateBrokerUrl,
  validateCarId,
} from '@/lib/settings-validation';

describe('validateBrokerUrl', () => {
  it('accepts valid ws and wss URLs', () => {
    for (const url of [
      'ws://localhost:9001/mqtt',
      'wss://10.169.136.246:9001/mqtt',
      'wss://broker.local/mqtt',
      'ws://192.168.1.20',
    ]) {
      expect(validateBrokerUrl(url).ok).toBe(true);
    }
  });

  it('trims surrounding whitespace', () => {
    const result = validateBrokerUrl('  wss://host:9001/mqtt  ');
    expect(result).toEqual({ ok: true, value: 'wss://host:9001/mqtt' });
  });

  it('defaults a missing port to 9001 and a missing path to /mqtt', () => {
    expect(validateBrokerUrl('ws://10.169.136.246/mqtt')).toEqual({
      ok: true,
      value: 'ws://10.169.136.246:9001/mqtt',
    });
    expect(validateBrokerUrl('ws://192.168.1.20')).toEqual({
      ok: true,
      value: 'ws://192.168.1.20:9001/mqtt',
    });
    expect(validateBrokerUrl('wss://broker.local/mqtt')).toEqual({
      ok: true,
      value: 'wss://broker.local:9001/mqtt',
    });
  });

  it('rejects empty, non-websocket and hostless URLs', () => {
    for (const url of ['', '   ', 'mqtt://host:1883', 'https://host', 'wss://', 'wss:///mqtt']) {
      expect(validateBrokerUrl(url).ok).toBe(false);
    }
  });

  it('rejects spaces inside the URL', () => {
    expect(validateBrokerUrl('wss://host:9001 /mqtt').ok).toBe(false);
  });

  it('rejects a non-numeric port', () => {
    expect(validateBrokerUrl('wss://host:abc/mqtt').ok).toBe(false);
  });

  it('accepts bracketed IPv6 hosts', () => {
    expect(validateBrokerUrl('wss://[::1]:9001/mqtt').ok).toBe(true);
  });
});

describe('isInsecureBrokerUrl', () => {
  it('flags cleartext ws URLs only', () => {
    expect(isInsecureBrokerUrl('ws://host:9001/mqtt')).toBe(true);
    expect(isInsecureBrokerUrl('WSS://host:9001/mqtt')).toBe(false);
  });
});

describe('validateCarId', () => {
  it('accepts simple topic-safe identifiers', () => {
    expect(validateCarId('car-001').ok).toBe(true);
    expect(validateCarId('car_1.test').ok).toBe(true);
  });

  it('rejects empty, spaced, slashed or wildcard ids', () => {
    for (const id of ['', '  ', 'car 001', 'car/001', 'car+', 'car#']) {
      expect(validateCarId(id).ok).toBe(false);
    }
  });
});
