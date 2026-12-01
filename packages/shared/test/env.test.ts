import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { describe, expect, it } from 'vitest';
import { envSchema, loadEnv } from '../src/index.js';

const example = parseEnv(
  readFileSync(new URL('../../../.env.example', import.meta.url), 'utf8'),
) as Record<string, string>;

describe('loadEnv', () => {
  it('accepts .env.example, which documents every variable', () => {
    expect(() => loadEnv(example)).not.toThrow();
    for (const key of Object.keys(envSchema.shape)) expect(example).toHaveProperty(key);
  });

  it.each(['JWT_SECRET', 'CSRF_SECRET', 'IP_HASH_KEY', 'S3_SECRET_KEY', 'DATABASE_APP_URL'])(
    'fails naming %s when it is missing',
    (key) => {
      expect(() => loadEnv({ ...example, [key]: undefined })).toThrow(key);
      expect(() => loadEnv({ ...example, [key]: '' })).toThrow(key);
    },
  );

  it('rejects short secrets without printing them', () => {
    const error = (() => {
      try {
        loadEnv({ ...example, JWT_SECRET: 'hunter2' });
      } catch (e) {
        return String(e);
      }
      return '';
    })();
    expect(error).toContain('JWT_SECRET');
    expect(error).not.toContain('hunter2');
  });

  it('refuses local-only values, shared keys, and http in production', () => {
    const production = { ...example, NODE_ENV: 'production' };
    expect(() => loadEnv(production)).toThrow(/local-only/);
    expect(() => loadEnv(production)).toThrow(/WEB_ORIGIN/);
    const key = 'k'.repeat(40);
    const shared = Object.fromEntries(
      Object.entries(production).map(([k, v]) => [k, v.replaceAll('local-only', 'real')]),
    );
    const keys = { JWT_SECRET: key, CSRF_SECRET: key, IP_HASH_KEY: key };
    expect(() => loadEnv({ ...shared, WEB_ORIGIN: 'https://x.test', ...keys })).toThrow(/differ/);
  });
});
