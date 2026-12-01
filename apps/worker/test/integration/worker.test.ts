import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAppDb, type AppDb } from '@certiflow/db';
import { seedFixtures, TENANT_A, TENANT_B, USERS } from '@certiflow/db/seed/fixtures';
import {
  startPostgres,
  startRedis,
  type TestPostgres,
  type TestRedis,
} from '@certiflow/db/testing';
import { UnrecoverableError } from 'bullmq';
import { enqueueJob } from '@certiflow/domain';
import {
  createConsumer,
  createLogger,
  createMemoryStorage,
  createQueues,
  createTestTransport,
  DEAD_LETTER_QUEUE,
  type TestTransport,
} from '@certiflow/platform';
import { NOTIFICATION_TYPES, type NotifyPayload } from '../../src/processors/notify.processor.js';
import { runJob } from '../../src/run-job.js';
import { startWorker } from '../../src/worker.js';

let pg: TestPostgres;
let redis: TestRedis;
let db: AppDb;
let email: TestTransport;
const log = createLogger('test', 'silent');

beforeAll(async () => {
  [pg, redis] = await Promise.all([startPostgres(), startRedis()]);
  await seedFixtures(pg.ownerUrl);
  db = createAppDb(pg.appUrl);
});
beforeEach(async () => {
  await redis.flush();
  await pg.ownerQuery('delete from notifications');
  await pg.ownerQuery('delete from jobs');
  email = createTestTransport();
});
afterAll(async () => {
  await db?.close();
  await redis?.stop();
  await pg?.stop();
});

interface JobRow {
  status: string;
  attempts: number;
  error: string | null;
  finished_at: Date | null;
}
const jobRow = async (id: string) =>
  (await pg.ownerQuery<JobRow>('select * from jobs where id = $1', [id]))[0];
const notify = (payload: NotifyPayload, tenantId = TENANT_A.id) =>
  db.withTenant(tenantId, (tx) => enqueueJob(tx, { tenantId, type: 'notify', payload }));
const start = () =>
  startWorker({
    db,
    redisUrl: redis.url,
    email,
    log,
    outboxIntervalMs: 50,
    storage: createMemoryStorage(),
    renderer: { certificate: async () => new Uint8Array() },
    keys: new Map(),
    publicUrl: 'https://cf.test',
  });
const until = (check: () => Promise<void> | void) =>
  vi.waitFor(check, { timeout: 25_000, interval: 50 });

describe('notifications', () => {
  it.each(NOTIFICATION_TYPES)(
    'sends one email and one in-app notification for %s',
    async (event) => {
      const id = await notify({ event, recipient: { userId: USERS.learnerA.id } });
      const stop = start();
      await until(async () => expect(await jobRow(id)).toMatchObject({ status: 'completed' }));
      await stop();
      expect(email.sent.map((m) => m.to)).toEqual([USERS.learnerA.email]);
      const rows = await pg.ownerQuery('select type, user_id from notifications');
      expect(rows).toEqual([{ type: event, user_id: USERS.learnerA.id }]);
    },
  );

  it('emails invitees who have no account', async () => {
    const id = await notify({ event: 'invitation', recipient: { email: 'new@x.test' } });
    const stop = start();
    await until(async () => expect(await jobRow(id)).toMatchObject({ status: 'completed' }));
    await stop();
    expect(email.sent.map((m) => m.to)).toEqual(['new@x.test']);
  });

  it('never reveals a revocation reason', async () => {
    await notify({
      event: 'credential_revoked',
      recipient: { userId: USERS.learnerA.id },
      data: { reason: 'private-reason' },
    });
    const stop = start();
    await until(() => expect(email.sent).toHaveLength(1));
    await stop();
    expect(JSON.stringify(email.sent)).not.toContain('private-reason');
  });

  it.each([
    ['another tenant’s user', USERS.learnerB.id],
    ['a deactivated user', USERS.deactivatedA.id],
  ])('sends nothing to %s', async (_, userId) => {
    const id = await notify({ event: 'enrollment', recipient: { userId } });
    const stop = start();
    await until(async () => expect(await jobRow(id)).toMatchObject({ status: 'completed' }));
    await stop();
    expect(email.sent).toEqual([]);
    expect(await pg.ownerQuery('select 1 from notifications')).toEqual([]);
  });
});

describe('retries', () => {
  it('retries temporary failures without duplicating the notification', async () => {
    email.failNext(1);
    const id = await notify({ event: 'enrollment', recipient: { userId: USERS.learnerA.id } });
    const stop = start();
    await until(async () =>
      expect(await jobRow(id)).toMatchObject({ status: 'completed', attempts: 2, error: null }),
    );
    await stop();
    expect(email.sent).toHaveLength(1);
    expect(await pg.ownerQuery('select 1 from notifications')).toHaveLength(1);
  });

  it('dead-letters after 3 attempts and records why', async () => {
    email.failNext(99);
    const id = await notify({ event: 'enrollment', recipient: { userId: USERS.learnerA.id } });
    const stop = start();
    await until(async () => expect(await jobRow(id)).toMatchObject({ status: 'failed' }));
    const queues = createQueues(redis.url);
    await until(async () =>
      expect(await queues.get(DEAD_LETTER_QUEUE).getJob(id)).toMatchObject({
        data: { jobId: id, tenantId: TENANT_A.id },
      }),
    );
    await queues.close();
    await stop();
    expect(await jobRow(id)).toMatchObject({ attempts: 3, error: 'Simulated SMTP failure' });
    expect((await jobRow(id)).finished_at).toBeInstanceOf(Date);
  });

  it('re-runs a job that BullMQ abandoned while its row was unfinished', async () => {
    const id = await notify({ event: 'enrollment', recipient: { userId: USERS.learnerA.id } });
    const queues = createQueues(redis.url);
    await queues.add('notify', { jobId: id, tenantId: TENANT_A.id });
    const dying = createConsumer(redis.url, 'notify', queues, async () => {
      throw new UnrecoverableError('stalled');
    });
    await until(async () =>
      expect(await (await queues.get('notify').getJob(id))?.isFailed()).toBe(true),
    );
    await dying.close();
    await queues.close();
    const stop = start();
    await until(async () => expect(await jobRow(id)).toMatchObject({ status: 'completed' }));
    await stop();
  });

  it('fails malformed payloads', async () => {
    const id = await db.withTenant(TENANT_A.id, (tx) =>
      enqueueJob(tx, { tenantId: TENANT_A.id, type: 'notify', payload: { event: 'nope' } }),
    );
    const stop = start();
    await until(async () => expect(await jobRow(id)).toMatchObject({ status: 'failed' }));
    await stop();
  });
});

describe('runJob', () => {
  const payload: NotifyPayload = { event: 'enrollment', recipient: { userId: USERS.learnerA.id } };

  it('does not run a job under the wrong tenant', async () => {
    const id = await notify(payload);
    const handler = vi.fn();
    await runJob({ db }, { jobId: id, tenantId: TENANT_B.id }, handler);
    expect(handler).not.toHaveBeenCalled();
    expect(await jobRow(id)).toMatchObject({ status: 'queued', attempts: 0 });
  });

  it('gives the handler a transaction limited to the job’s tenant', async () => {
    const id = await notify(payload);
    await runJob({ db }, { jobId: id, tenantId: TENANT_A.id }, async (job) => {
      const rows = await job.withTenant((tx) => tx.query.jobs.findMany());
      expect(rows.map((r) => r.tenantId)).toEqual([TENANT_A.id]);
    });
    expect(await jobRow(id)).toMatchObject({ status: 'completed' });
  });

  it('closes a job whose worker died during its last attempt', async () => {
    const id = await notify(payload);
    await pg.ownerQuery(`update jobs set status = 'running', attempts = 3 where id = $1`, [id]);
    const handler = vi.fn();
    await runJob({ db }, { jobId: id, tenantId: TENANT_A.id }, handler);
    expect(handler).not.toHaveBeenCalled();
    expect(await jobRow(id)).toMatchObject({ status: 'failed' });
  });
});
