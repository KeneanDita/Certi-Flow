import { createAppDb, type AppDb } from '@certiflow/db';
import {
  startPostgres,
  startRedis,
  type TestPostgres,
  type TestRedis,
} from '@certiflow/db/testing';
import { seedFixtures, TENANT_A, TENANT_B } from '@certiflow/db/seed/fixtures';
import { createQueues, type Queues } from '@certiflow/platform';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { dispatchTenant } from '../../../apps/worker/src/schedules/outbox.js';
import { runJob } from '../../../apps/worker/src/run-job.js';
import { enqueueJob } from '../src/outbox.js';

let pg: TestPostgres;
let redis: TestRedis;
let db: AppDb;
let queues: Queues;

beforeAll(async () => {
  [pg, redis] = await Promise.all([startPostgres(), startRedis()]);
  await seedFixtures(pg.ownerUrl);
  db = createAppDb(pg.appUrl);
});
beforeEach(async () => {
  await queues?.close();
  await redis.flush();
  await pg.ownerQuery('delete from jobs');
  queues = createQueues(redis.url);
});
afterAll(async () => {
  await queues?.close();
  await db?.close();
  await redis?.stop();
  await pg?.stop();
});

const newJob = (key: string, tenantId = TENANT_A.id) =>
  db.withTenant(tenantId, (tx) => enqueueJob(tx, { tenantId, type: 'notify', payload: { key } }));

describe('transactional outbox', () => {
  it('enqueues nothing when the caller’s transaction rolls back', async () => {
    await expect(
      db.withTenant(TENANT_A.id, async (tx) => {
        await enqueueJob(tx, { tenantId: TENANT_A.id, type: 'notify', payload: {} });
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
    expect(await dispatchTenant({ db, queues }, TENANT_A.id)).toBe(0);
  });

  it('does not lose a job when the process dies between commit and enqueue', async () => {
    const id = await newJob('a'); // committed; nothing has reached Redis
    expect(await queues.get('notify').getJob(id)).toBeUndefined();
    await dispatchTenant({ db, queues }, TENANT_A.id);
    const job = await queues.get('notify').getJob(id);
    expect(job?.data).toEqual({ jobId: id, tenantId: TENANT_A.id });
  });

  it('does not duplicate a job when the dispatcher repeats or runs concurrently', async () => {
    await newJob('a');
    await Promise.all(Array.from({ length: 5 }, () => dispatchTenant({ db, queues }, TENANT_A.id)));
    expect(await queues.get('notify').getJobCountByTypes('waiting', 'delayed')).toBe(1);
  });

  it('recovers when Redis loses everything after dispatch', async () => {
    const id = await newJob('a');
    await dispatchTenant({ db, queues }, TENANT_A.id);
    await redis.flush();
    await dispatchTenant({ db, queues }, TENANT_A.id);
    expect(await queues.get('notify').getJob(id)).toBeDefined();
  });

  it('recovers a job whose worker and Redis both died while it was running', async () => {
    const id = await newJob('a');
    await pg.ownerQuery(`update jobs set status = 'running', attempts = 1 where id = $1`, [id]);
    await dispatchTenant({ db, queues }, TENANT_A.id);
    expect(await queues.get('notify').getJob(id)).toBeDefined();
  });

  it('runs the work once even if a completed job is delivered again', async () => {
    const id = await newJob('a');
    let runs = 0;
    const handler = async () => {
      runs += 1;
    };
    const deliver = () => runJob({ db }, { jobId: id, tenantId: TENANT_A.id }, handler);
    await deliver();
    await deliver();
    expect(runs).toBe(1);
    expect(await dispatchTenant({ db, queues }, TENANT_A.id)).toBe(0);
  });

  it('dispatches only the given tenant’s jobs', async () => {
    const b = await newJob('b', TENANT_B.id);
    await dispatchTenant({ db, queues }, TENANT_A.id);
    expect(await queues.get('notify').getJob(b)).toBeUndefined();
  });

  it('rejects a job whose tenant is not the transaction’s tenant', async () => {
    await expect(
      db.withTenant(TENANT_A.id, (tx) =>
        enqueueJob(tx, { tenantId: TENANT_B.id, type: 'notify', payload: {} }),
      ),
    ).rejects.toThrow();
  });
});
