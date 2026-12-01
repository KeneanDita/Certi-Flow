import { randomBytes } from 'node:crypto';

// Crockford base32: no I, L, O, or U, so IDs survive being read aloud or typed.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const PUBLIC_ID = /^CF-\d{4}(-[0-9A-HJKMNP-TV-Z]{4}){4}$/;

/** 80 random bits (R8): 16 characters of 5 bits each. 256 is a multiple of 32, so no bias. */
export function newPublicId(now = new Date()): string {
  const chars = Array.from(randomBytes(16), (byte) => ALPHABET[byte % 32]).join('');
  return `CF-${now.getUTCFullYear()}-${chars.match(/.{4}/g)?.join('-')}`;
}

/** The canonical form of a typed ID, or null. */
export function normalizePublicId(input: string): string | null {
  if (input.length > 64) return null;
  const compact = input.toUpperCase().replace(/[\s-]/g, '');
  const match = /^CF(\d{4})([0-9A-Z]{16})$/.exec(compact);
  if (!match?.[1] || !match[2]) return null;
  const body = match[2].replace(/O/g, '0').replace(/[IL]/g, '1');
  const id = `CF-${match[1]}-${body.match(/.{4}/g)?.join('-')}`;
  return PUBLIC_ID.test(id) ? id : null;
}
