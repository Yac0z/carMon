import { z } from 'zod';

import { generateId } from '@/lib/ids';

describe('generateId', () => {
  it('produces valid RFC 4122 v4 UUIDs accepted by strict validators', () => {
    for (let i = 0; i < 200; i++) {
      const id = generateId();
      expect(z.string().uuid().safeParse(id).success).toBe(true);
      expect(id[14]).toBe('4'); // version nibble
      expect(['8', '9', 'a', 'b']).toContain(id[19]); // variant nibble
    }
  });

  it('is unique across calls', () => {
    const ids = new Set(Array.from({ length: 500 }, () => generateId()));
    expect(ids.size).toBe(500);
  });
});
