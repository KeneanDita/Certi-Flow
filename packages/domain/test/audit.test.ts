import { describe, expect, it } from 'vitest';
import { hashIp, redact } from '../src/index.js';

describe('audit helpers', () => {
  it('keys IP hashes', () => {
    expect(hashIp('1.2.3.4', 'k1')).toMatch(/^[0-9a-f]{64}$/);
    expect(hashIp('1.2.3.4', 'k1')).not.toBe(hashIp('1.2.3.4', 'k2'));
  });
  it('keeps ordinary values and dates', () => {
    const at = new Date(0);
    expect(redact({ a: [1, null, { b: 'x' }], at })).toEqual({
      a: [1, null, { b: 'x' }],
      at: at.toISOString(),
    });
  });
});
