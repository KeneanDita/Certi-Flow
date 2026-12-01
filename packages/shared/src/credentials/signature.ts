import { createHmac, timingSafeEqual } from 'node:crypto';
import type { SigningKeys } from './signing-keys.js';

export type KeyState = 'active' | 'verify_only' | 'retired';

const mac = (publicId: string, version: number, secret: string) =>
  createHmac('sha256', secret).update(`${publicId}.${version}`).digest();

export function signCredential(publicId: string, version: number, keys: SigningKeys): string {
  const secret = keys.get(version);
  if (!secret) throw new Error(`Signing key version ${version} has no secret loaded`);
  return mac(publicId, version, secret).toString('base64url');
}

/** Compared as bytes in constant time, and only in the exact encoding signCredential() produces. */
function matches(publicId: string, version: number, secret: string, sig: string): boolean {
  const expected = mac(publicId, version, secret);
  const actual = Buffer.from(sig, 'base64url');
  return (
    actual.length === expected.length &&
    timingSafeEqual(actual, expected) &&
    actual.toString('base64url') === sig
  );
}

/**
 * The versions `sig` is correct for: at most one, as the version is signed. The database compares
 * this with the credential's own version, so it can withhold the record until they agree.
 */
export function matchingVersions(
  publicId: string,
  sig: string | undefined,
  keys: SigningKeys,
): number[] {
  if (!sig || sig.length > 64) return [];
  return [...keys].flatMap(([version, secret]) =>
    matches(publicId, version, secret, sig) ? [version] : [],
  );
}

/** Uses the version on the record (R7). Throws if its secret is missing: that is not an answer. */
export function verifySignature(
  record: { publicId: string; keyVersion: number; keyState: KeyState },
  sig: string | undefined,
  keys: SigningKeys,
): boolean {
  if (record.keyState === 'retired') return false;
  const secret = keys.get(record.keyVersion);
  if (!secret) throw new Error(`Signing key version ${record.keyVersion} has no secret loaded`);
  return !!sig && sig.length <= 64 && matches(record.publicId, record.keyVersion, secret, sig);
}

export const verifyUrl = (
  publicUrl: string,
  publicId: string,
  version: number,
  keys: SigningKeys,
): string =>
  `${publicUrl.replace(/\/$/, '')}/v/${publicId}?sig=${signCredential(publicId, version, keys)}`;
