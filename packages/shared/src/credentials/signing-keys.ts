export type SigningKeys = Map<number, string>;

/** Parses SIGNING_KEYS. Errors name the problem but never the secret. */
export function parseSigningKeys(value: string): SigningKeys {
  const keys: SigningKeys = new Map();
  for (const entry of value.split(',')) {
    const colon = entry.indexOf(':');
    const version = Number(entry.slice(0, colon));
    const secret = entry.slice(colon + 1).trim();
    if (colon < 1 || !Number.isSafeInteger(version) || version < 1) {
      throw new Error('entries must be version:secret');
    }
    if (secret.length < 32) throw new Error(`version ${version} must have at least 32 characters`);
    if (keys.has(version)) throw new Error(`version ${version} is repeated`);
    if ([...keys.values()].includes(secret)) throw new Error('versions must not share a secret');
    keys.set(version, secret);
  }
  return keys;
}
