import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Controller, Get, Inject, Param, Post, Req } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { eq } from 'drizzle-orm';
import { Redis } from 'ioredis';
import { z } from 'zod';
import {
  createAppDb,
  createPlatformDb,
  createVerifierDb,
  oneOrNotFound,
  ownedBy,
  users,
  type AppDb,
} from '@certiflow/db';
import {
  SEED_PASSWORD,
  resetCredentials,
  seedFixtures,
  TENANT_A,
  TENANT_B,
  type FixtureUser,
} from '@certiflow/db/seed/fixtures';
import { startPostgres, startRedis } from '@certiflow/db/testing';
import { createLogger, createMemoryStorage } from '@certiflow/platform';
import { loadEnv, type Env } from '@certiflow/shared';
import { parseSigningKeys } from '@certiflow/shared/credentials';
import { createApp } from '../src/app.js';
import { API, APP_DB, type AppRequest } from '../src/common/context.js';
import { Api } from '../src/common/http.module.js';
import { RateLimit, type Bucket } from '../src/common/rate-limit.guard.js';
import { Requires } from '../src/common/rbac.guard.js';

/** Test-only routes for the guards and query scoping, until stories add real ones. */
@Controller(API)
export class ProbeController {
  constructor(@Inject(APP_DB) private readonly db: AppDb) {}

  @Get('auth/probe')
  @Requires('session.use')
  @Api({ summary: 'Any signed-in user' })
  probe(@Req() req: AppRequest) {
    return req.ctx.actor;
  }

  @Get('probe/admin')
  @Requires('learner.manage')
  @Api({ summary: 'Tenant admins' })
  admin() {
    return { ok: true };
  }

  @Get('probe/users/:id')
  @Requires('session.use')
  @Api({ summary: 'Own record, or any in the tenant', params: z.object({ id: z.uuid() }) })
  async user(@Req() req: AppRequest, @Param('id') id: string) {
    const actor = req.ctx.actor;
    if (!actor?.tenantId) throw new Error('tenant route');
    return this.db.withTenant(actor.tenantId, async (tx) =>
      oneOrNotFound(
        await tx
          .select({ id: users.id })
          .from(users)
          .where(
            ownedBy(
              actor,
              users.id,
              { any: 'learner.manage', own: 'credential.view_own' },
              eq(users.id, id),
            ),
          ),
      ),
    );
  }

  @Post('probe/ai')
  @Requires('session.use')
  @RateLimit('ai')
  @Api({ summary: 'Rate-limited per user' })
  ai() {
    return { ok: true };
  }

  @Post('probe/echo')
  @Requires('session.use')
  @Api({ summary: 'Validated body', body: z.object({ n: z.number() }) })
  echo(@Req() req: AppRequest) {
    return { body: req.body as unknown, query: req.query };
  }

  @Get('probe/crash')
  @Requires('session.use')
  @Api({ summary: 'Unexpected error' })
  crash() {
    throw new Error('secret internal detail');
  }
}

/** Declares no access, so the deny default must reject it. */
@Controller(API)
export class UndeclaredController {
  @Get('probe/undeclared')
  @Api({ summary: 'No access declaration' })
  get() {
    return { leaked: true };
  }
}

export interface Reply {
  status: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any;
  headers: Record<string, string | string[] | undefined>;
  setCookie(name: string): string;
  cookie(name: string): string;
}
type Headers = Record<string, string>;

export interface Session {
  accessToken: string;
  refreshToken: string;
  csrfToken: string;
  refresh(): Promise<Reply>;
  refreshWith(token: string, csrf: string): Promise<Reply>;
  logout(): Promise<Reply>;
}

export async function startHarness(extra = [ProbeController, UndeclaredController]) {
  const [pg, redisServer] = await Promise.all([startPostgres(), startRedis()]);
  const key = (name: string) => `${name}-${'x'.repeat(40)}`;
  const env: Env = loadEnv({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    BASE_DOMAIN: 'certiflow.test',
    WEB_ORIGIN: 'http://localhost:5173',
    DATABASE_APP_URL: pg.appUrl,
    DATABASE_PLATFORM_URL: pg.platformUrl,
    DATABASE_VERIFIER_URL: pg.verifierUrl,
    REDIS_URL: redisServer.url,
    S3_ENDPOINT: 'http://127.0.0.1:1',
    S3_REGION: 'us-east-1',
    S3_BUCKET: 'test',
    S3_ACCESS_KEY: 'x',
    S3_SECRET_KEY: 'x',
    SMTP_URL: 'smtp://127.0.0.1:1',
    MAIL_FROM: 'a@certiflow.test',
    SIGNING_KEYS: `1:${key('sign1')},2:${key('sign2')}`,
    PUBLIC_URL: 'https://cf.test',
    JWT_SECRET: key('jwt'),
    CSRF_SECRET: key('csrf'),
    IP_HASH_KEY: key('ip'),
    RATE_LIMIT_AUTH: '1000',
  });
  const defaults = { ...env };
  const db = createAppDb(pg.appUrl);
  const platform = createPlatformDb(pg.platformUrl);
  const verifier = createVerifierDb(pg.verifierUrl);
  const storage = createMemoryStorage();
  const keys = parseSigningKeys(env.SIGNING_KEYS);
  const redis = new Redis(redisServer.url);
  redis.on('error', () => {});
  const app: NestExpressApplication = await createApp(
    { env, db, platform, redis, verifier, storage, keys, log: createLogger('api', 'silent') },
    extra,
  );
  await app.listen(0, '127.0.0.1');
  const { port } = app.getHttpServer().address() as AddressInfo;

  const send = (method: string, path: string, body?: unknown, headers: Headers = {}) =>
    new Promise<Reply>((resolve, reject) => {
      const payload =
        body === undefined || typeof body === 'string' || body instanceof Uint8Array
          ? body
          : JSON.stringify(body);
      const req = httpRequest(
        {
          host: '127.0.0.1',
          port,
          method,
          path,
          headers: { ...(payload && { 'content-type': 'application/json' }), ...headers },
        },
        (res) => {
          let text = '';
          res.setEncoding('utf8');
          res.on('data', (chunk: string) => (text += chunk));
          res.on('end', () => {
            const cookies = res.headers['set-cookie'] ?? [];
            const setCookie = (name: string) => cookies.find((c) => c.startsWith(`${name}=`)) ?? '';
            let parsed: unknown = text;
            try {
              parsed = JSON.parse(text);
            } catch {
              /* not JSON */
            }
            resolve({
              status: res.statusCode ?? 0,
              body: parsed,
              headers: res.headers,
              setCookie,
              cookie: (name) =>
                decodeURIComponent(
                  setCookie(name)
                    .split(';')[0]
                    .slice(name.length + 1),
                ),
            });
          });
        },
      );
      req.on('error', reject);
      req.end(payload);
    });
  const post = (path: string, body?: unknown, headers?: Headers) =>
    send('POST', path, body, headers);

  const base = (user: FixtureUser) =>
    `${user.tenantId ? `/t/${user.tenantId === TENANT_A.id ? TENANT_A.slug : TENANT_B.slug}` : ''}/${API}`;

  async function login(user: FixtureUser): Promise<Session> {
    const res = await post(`${base(user)}/auth/login`, {
      email: user.email,
      password: SEED_PASSWORD,
    });
    if (res.status !== 200)
      throw new Error(`Login failed: ${res.status} ${JSON.stringify(res.body)}`);
    const refreshToken = res.cookie('cf_refresh');
    const { accessToken, csrfToken } = res.body as { accessToken: string; csrfToken: string };
    const withCookie = (action: string) => (token: string, csrf: string) =>
      post(`${base(user)}/auth/${action}`, undefined, {
        cookie: `cf_refresh=${token}`,
        'x-csrf-token': csrf,
      });
    return {
      accessToken,
      refreshToken,
      csrfToken,
      refresh: () => withCookie('refresh')(refreshToken, csrfToken),
      refreshWith: withCookie('refresh'),
      logout: () => withCookie('logout')(refreshToken, csrfToken),
    };
  }

  return {
    app,
    pg,
    env,
    db,
    redis,
    platform,
    verifier,
    storage,
    keys,
    upload: (path: string, file: Uint8Array, headers: Headers = {}) => {
      const boundary = 'cf-test-boundary';
      const body = Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="c.pdf"\r\n` +
            'Content-Type: application/pdf\r\n\r\n',
        ),
        file,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);
      return send('POST', path, body, {
        'content-type': `multipart/form-data; boundary=${boundary}`,
        ...headers,
      });
    },
    send,
    post,
    get: (path: string, headers?: Headers) => send('GET', path, undefined, headers),
    base,
    login,
    bearer: async (user: FixtureUser): Promise<Headers> => ({
      authorization: `Bearer ${(await login(user)).accessToken}`,
    }),
    /** Applies until reset(). */
    setRateLimit(bucket: Bucket, limit: number) {
      env[`RATE_LIMIT_${bucket.toUpperCase()}` as 'RATE_LIMIT_AUTH'] = limit;
    },
    /** Back to seeded state. audit_logs is append-only, so its trigger is bypassed as superuser. */
    async reset() {
      Object.assign(env, defaults);
      storage.clear();
      await redis.flushall();
      await resetCredentials(pg.ownerUrl);
      await pg.ownerQuery(`delete from signing_keys`);
      await pg.ownerQuery(`update tenants set branding_json = '{}'`);
      await pg.ownerQuery('delete from notifications');
      await pg.ownerQuery('delete from jobs');
      await pg.ownerQuery('delete from sessions');
      await pg.ownerQuery(
        `do $$ begin
           set local session_replication_role = replica;
           delete from audit_logs;
         end $$`,
      );
      await seedFixtures(pg.ownerUrl);
    },
    async stop() {
      await app.close();
      redis.disconnect();
      await Promise.all([db.close(), platform.close(), verifier.close()]);
      await Promise.all([pg.stop(), redisServer.stop()]);
    },
  };
}
export type Harness = Awaited<ReturnType<typeof startHarness>>;
