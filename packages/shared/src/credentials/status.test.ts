import { describe, expect, it } from 'vitest';
import {
  addMonths,
  canTransition,
  CREDENTIAL_STATUSES,
  effectiveStatus,
  newPublicId,
  normalizePublicId,
  PUBLIC_ID,
  reminderDue,
} from './index.js';

const at = (s: string) => new Date(s);
const now = at('2026-12-01T00:00:00Z');
const past = at('2026-11-30T23:59:59Z');
const future = at('2026-12-01T00:00:01Z');

describe('effectiveStatus', () => {
  it.each([
    ['valid', null, 'valid'],
    ['valid', future, 'valid'],
    ['valid', now, 'expired'],
    ['valid', past, 'expired'],
    ['expired', past, 'expired'],
    ['revoked', null, 'revoked'],
    ['revoked', future, 'revoked'],
    ['revoked', past, 'revoked'],
  ] as const)('%s expiring %s is %s', (status, expiresAt, expected) => {
    expect(effectiveStatus({ status, expiresAt }, now)).toBe(expected);
  });
});

describe('canTransition', () => {
  const allowed = ['valid>expired', 'valid>revoked', 'expired>revoked'];
  for (const from of CREDENTIAL_STATUSES) {
    for (const to of CREDENTIAL_STATUSES) {
      const ok = allowed.includes(`${from}>${to}`);
      it(`${from} -> ${to} is ${ok ? 'allowed' : 'refused'}`, () => {
        expect(canTransition(from, to)).toBe(ok);
      });
    }
  }
});

describe('addMonths', () => {
  it.each([
    ['2026-01-31T10:00:00Z', 1, '2026-02-28T10:00:00Z'],
    ['2028-01-31T10:00:00Z', 1, '2028-02-29T10:00:00Z'],
    ['2028-02-29T10:00:00Z', 12, '2029-02-28T10:00:00Z'],
    ['2026-12-01T10:00:00Z', 12, '2027-12-01T10:00:00Z'],
  ])('%s + %s = %s', (from, n, to) => {
    expect(addMonths(at(from), n)).toEqual(at(to));
  });
});

describe('reminderDue', () => {
  const day = 86_400_000;
  const due = (daysLeft: number, lifeDays = 365) => {
    const expiresAt = new Date(now.getTime() + daysLeft * day);
    const issuedAt = new Date(expiresAt.getTime() - lifeDays * day);
    return reminderDue({ issuedAt, expiresAt }, now);
  };
  it.each([
    [61, null],
    [60, 60],
    [31, 60],
    [30, 30],
    [8, 30],
    [7, 7],
    [0.5, 7],
    [0, null],
    [-1, null],
  ])('%s days left -> %s', (left, point) => expect(due(left)).toBe(point));
  it('skips points that had passed before the credential was issued', () => {
    expect(due(30, 45)).toBe(30);
    expect(due(44, 45)).toBeNull();
    expect(due(20, 20)).toBeNull();
  });
});

describe('public IDs', () => {
  it('have 80 random bits in the documented form, and do not repeat', () => {
    const ids = Array.from({ length: 2_000 }, () => newPublicId(now));
    expect(new Set(ids).size).toBe(2_000);
    for (const id of ids) expect(id).toMatch(PUBLIC_ID);
    expect(ids[0]).toMatch(/^CF-2026(-[0-9A-HJKMNP-TV-Z]{4}){4}$/);
    const seen = new Set(ids.flatMap((id) => [...id.slice(8).replaceAll('-', '')]));
    expect(seen.size).toBe(32);
  });
  it('tolerates how people type them', () => {
    expect(normalizePublicId(' cf-2026-8h3k-92qx-oooo-iilL ')).toBe('CF-2026-8H3K-92QX-0000-1111');
    expect(normalizePublicId('CF20268H3K92QX00001111')).toBe('CF-2026-8H3K-92QX-0000-1111');
    for (const bad of ['', 'CF-2026', 'x'.repeat(5000), "CF-2026-8H3K-92QX-0000-111'"]) {
      expect(normalizePublicId(bad)).toBeNull();
    }
  });
});
