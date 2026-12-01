import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { matchingVersions, parseSigningKeys, signCredential, verifySignature } from './index.js';

const S1 = 'first-secret-'.repeat(3);
const S2 = 'second-secret-'.repeat(3);
const keys = parseSigningKeys(`1:${S1},2:${S2}`);
const ID = 'CF-2026-8H3K-92QX-0000-ZZZZ';
const sig = signCredential(ID, 1, keys);
const row = (keyVersion: number, keyState: 'active' | 'verify_only' | 'retired') => ({
  publicId: ID,
  keyVersion,
  keyState,
});

describe('signCredential', () => {
  it('is HMAC-SHA256 over the ID and key version', () => {
    expect(sig).toBe(createHmac('sha256', S1).update(`${ID}.1`).digest('base64url'));
  });
  it('binds the version, even when two versions share a secret', () => {
    const same = new Map([
      [1, S1],
      [2, S1],
    ]);
    expect(signCredential(ID, 1, same)).not.toBe(signCredential(ID, 2, same));
  });
  it('refuses a version that has no secret', () => {
    expect(() => signCredential(ID, 9, keys)).toThrow(/9/);
  });
});

describe('verifySignature', () => {
  it.each(['active', 'verify_only'] as const)('accepts a key that is %s', (state) => {
    expect(verifySignature(row(1, state), sig, keys)).toBe(true);
  });
  it('rejects a retired key, even with a correct signature', () => {
    expect(verifySignature(row(1, 'retired'), sig, keys)).toBe(false);
  });
  it('uses the version from the record, never from the caller', () => {
    expect(verifySignature(row(2, 'active'), sig, keys)).toBe(false);
  });
  it('rejects a signature for another ID', () => {
    const other = signCredential('CF-2026-AAAA-AAAA-AAAA-AAAA', 1, keys);
    expect(verifySignature(row(1, 'active'), other, keys)).toBe(false);
  });
  it('rejects every single-character alteration', () => {
    for (let i = 0; i < sig.length; i++) {
      const altered = sig.slice(0, i) + (sig[i] === 'A' ? 'B' : 'A') + sig.slice(i + 1);
      expect(verifySignature(row(1, 'active'), altered, keys)).toBe(false);
    }
  });
  it.each([
    undefined,
    '',
    ' ',
    sig.slice(1),
    `${sig}A`,
    `${sig}=`,
    sig.toLowerCase(),
    'é'.repeat(43),
  ])('rejects %j', (value) => {
    expect(verifySignature(row(1, 'active'), value, keys)).toBe(false);
    expect(matchingVersions(ID, value, keys)).toEqual([]);
  });
  it('raises rather than answering when the secret is unavailable', () => {
    expect(() => verifySignature(row(9, 'active'), sig, keys)).toThrow();
  });
});

describe('matchingVersions', () => {
  it('names the only version a signature belongs to', () => {
    expect(matchingVersions(ID, sig, keys)).toEqual([1]);
    expect(matchingVersions(ID, signCredential(ID, 2, keys), keys)).toEqual([2]);
  });
});

describe('parseSigningKeys', () => {
  it.each(['', '1', '1:short', `0:${S1}`, `x:${S1}`, `1:${S1},1:${S2}`, `1:${S1},2:${S1}`])(
    'rejects %j without printing secrets',
    (value) => {
      let message = '';
      try {
        parseSigningKeys(value);
      } catch (e) {
        message = String(e);
      }
      expect(message).not.toBe('');
      expect(message).not.toContain(S1);
    },
  );
});
