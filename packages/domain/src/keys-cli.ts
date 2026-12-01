import { createAppDb, createPlatformDb } from '@certiflow/db';
import { parseSigningKeys } from '@certiflow/shared/credentials';
import { compromiseKey, rotateKey } from './keys.js';

const required = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required.`);
  return value;
};
const usage = 'Usage: npm run keys rotate <new version> | compromise <version> [replacement]';
const [command, ...args] = process.argv.slice(2);
const [version, replacement] = args.map(Number);
if (!version || args.some((a) => !/^\d+$/.test(a))) throw new Error(usage);

const db = createAppDb(required('DATABASE_APP_URL'));
const platform = createPlatformDb(required('DATABASE_PLATFORM_URL'));
const deps = { db, platform, keys: parseSigningKeys(required('SIGNING_KEYS')) };
try {
  if (command === 'rotate') await rotateKey(deps, version);
  else if (command === 'compromise') await compromiseKey(deps, version, replacement);
  else throw new Error(usage);
  console.log('Done.');
} finally {
  await Promise.all([db.close(), platform.close()]);
}
