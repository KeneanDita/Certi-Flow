import { createAppDb, createPlatformDb, createVerifierDb } from '@certiflow/db';
import { createLogger, createStorage, startTelemetry } from '@certiflow/platform';
import { loadEnv, storageConfig } from '@certiflow/shared';
import { parseSigningKeys } from '@certiflow/shared/credentials';
import { Redis } from 'ioredis';
import { createApp } from './app.js';

const env = loadEnv(process.env);
const log = createLogger('api', env.LOG_LEVEL);
const stopTelemetry = startTelemetry('certiflow-api', env.OTEL_EXPORTER_OTLP_ENDPOINT);
const db = createAppDb(env.DATABASE_APP_URL);
const platform = createPlatformDb(env.DATABASE_PLATFORM_URL);
const verifier = createVerifierDb(env.DATABASE_VERIFIER_URL);
const storage = createStorage(storageConfig(env));
const keys = parseSigningKeys(env.SIGNING_KEYS);
const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 1 });
redis.on('error', (err: unknown) => log.warn({ err }, 'redis error'));

const app = await createApp({ env, db, platform, redis, log, verifier, storage, keys });
await app.listen(env.PORT);
log.info({ port: env.PORT }, 'api started');

let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  log.info({ signal }, 'api stopping');
  setTimeout(() => process.exit(1), 10_000).unref();
  await app.close();
  redis.disconnect();
  await Promise.all([db.close(), platform.close(), verifier.close()]);
  storage.close();
  await stopTelemetry();
  process.exit(0);
}
process.on('SIGTERM', (s) => void shutdown(s));
process.on('SIGINT', (s) => void shutdown(s));
