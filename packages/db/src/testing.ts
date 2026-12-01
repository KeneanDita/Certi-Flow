import { GenericContainer, Wait } from 'testcontainers';
import pg from 'pg';
import { migrate } from './migrate.js';

/** Real, disposable PostgreSQL and Redis. Test-only; never imported by application code. */
export interface TestPostgres {
  ownerUrl: string;
  appUrl: string;
  platformUrl: string;
  verifierUrl: string;
  ownerQuery<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>;
  stop(): Promise<void>;
}

export async function startPostgres(): Promise<TestPostgres> {
  const container = await new GenericContainer('pgvector/pgvector:pg17')
    .withEnvironment({ POSTGRES_USER: 'owner', POSTGRES_PASSWORD: 'owner', POSTGRES_DB: 'test' })
    .withExposedPorts(5432)
    // The image starts once for initialization, then again for real.
    .withWaitStrategy(Wait.forLogMessage(/ready to accept connections/, 2))
    .withCommand(['postgres', '-c', 'fsync=off', '-c', 'max_connections=200'])
    .start();
  const at = (role: string) =>
    `postgres://${role}:${role}@${container.getHost()}:${container.getMappedPort(5432)}/test`;
  const urls = {
    app: at('app_user'),
    platform: at('platform_user'),
    verifier: at('verifier_user'),
  };
  await migrate(at('owner'), urls);
  const owner = new pg.Pool({ connectionString: at('owner'), max: 4 });
  owner.on('error', () => {});
  return {
    ownerUrl: at('owner'),
    appUrl: urls.app,
    platformUrl: urls.platform,
    verifierUrl: urls.verifier,
    ownerQuery: async <T>(text: string, params: unknown[] = []) =>
      (await owner.query(text, params)).rows as T[],
    stop: async () => {
      await owner.end();
      await container.stop();
    },
  };
}

export interface TestRedis {
  url: string;
  flush(): Promise<void>;
  stop(): Promise<void>;
}

export async function startRedis(): Promise<TestRedis> {
  const container = await new GenericContainer('redis:7-alpine')
    .withExposedPorts(6379)
    .withWaitStrategy(Wait.forLogMessage(/Ready to accept connections/))
    .start();
  return {
    url: `redis://${container.getHost()}:${container.getMappedPort(6379)}`,
    flush: async () => void (await container.exec(['redis-cli', 'flushall'])),
    stop: async () => void (await container.stop()),
  };
}
