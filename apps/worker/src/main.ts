import { createAppDb } from '@certiflow/db';
import {
  createLogger,
  createSmtpTransport,
  createStorage,
  startTelemetry,
} from '@certiflow/platform';
import { createRenderer } from '@certiflow/pdf';
import { loadEnv, storageConfig } from '@certiflow/shared';
import { parseSigningKeys } from '@certiflow/shared/credentials';
import { startWorker } from './worker.js';

const env = loadEnv(process.env);
const log = createLogger('worker', env.LOG_LEVEL);
const stopTelemetry = startTelemetry('certiflow-worker', env.OTEL_EXPORTER_OTLP_ENDPOINT);
const db = createAppDb(env.DATABASE_APP_URL);
const email = createSmtpTransport(env.SMTP_URL, env.MAIL_FROM);
const storage = createStorage(storageConfig(env));
await storage.ensureBucket();
const renderer = await createRenderer();
const stop = startWorker({
  db,
  redisUrl: env.REDIS_URL,
  email,
  log,
  storage,
  renderer,
  keys: parseSigningKeys(env.SIGNING_KEYS),
  publicUrl: env.PUBLIC_URL,
});
log.info('worker started');

let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  log.info({ signal }, 'worker stopping');
  // An interrupted job is retried, so exiting after the deadline loses nothing.
  setTimeout(() => process.exit(1), 30_000).unref();
  await stop();
  await renderer.close();
  storage.close();
  email.close();
  await db.close();
  await stopTelemetry();
  process.exit(0);
}
process.on('SIGTERM', (s) => void shutdown(s));
process.on('SIGINT', (s) => void shutdown(s));
