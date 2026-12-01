import { createAppDb, type AppDb } from '@certiflow/db';
import { startPostgres, type TestPostgres } from '@certiflow/db/testing';
import { seedFixtures, TENANT_A, TENANT_B } from '@certiflow/db/seed/fixtures';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  getUsage,
  PLAN_QUOTAS,
  QuotaExceededError,
  releaseQuota,
  reserveQuota,
} from '../src/quota.js';

let pg: TestPostgres;
let db: AppDb;

beforeAll(async () => {
  pg = await startPostgres();
  await seedFixtures(pg.ownerUrl);
  db = createAppDb(pg.appUrl, { max: 20 });
});
beforeEach(async () => {
  await pg.ownerQuery('delete from usage_counters');
  await pg.ownerQuery(`update tenants set plan = 'free', quotas_json = '{"credentials": 5}'`);
});
afterAll(async () => {
  await db?.close();
  await pg?.stop();
});

const reserve = (amount: number, tenantId = TENANT_A.id) =>
  db.withTenant(tenantId, (tx) => reserveQuota(tx, tenantId, 'credentials', amount));
const used = (tenantId = TENANT_A.id) =>
  db.withTenant(tenantId, async (tx) => (await getUsage(tx, tenantId, 'credentials')).used);

describe('quota reservation', () => {
  it('reserves up to the limit, then refuses and states the limit', async () => {
    await reserve(5);
    const error = await reserve(1).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(QuotaExceededError);
    expect(error).toMatchObject({ metric: 'credentials', limit: 5, used: 5, requested: 1 });
    expect(await used()).toBe(5);
  });

  it('refuses a first reservation larger than the limit', async () => {
    await expect(reserve(6)).rejects.toBeInstanceOf(QuotaExceededError);
    expect(await used()).toBe(0);
  });

  it('never exceeds the limit under concurrency', async () => {
    const results = await Promise.allSettled(Array.from({ length: 20 }, () => reserve(1)));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(5);
    expect(await used()).toBe(5);
  });

  it('reserves a batch all-or-nothing', async () => {
    await reserve(3);
    await expect(reserve(3)).rejects.toBeInstanceOf(QuotaExceededError);
    expect(await used()).toBe(3);
  });

  it('returns the reservation when the caller rolls back', async () => {
    await expect(
      db.withTenant(TENANT_A.id, async (tx) => {
        await reserveQuota(tx, TENANT_A.id, 'credentials', 2);
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
    expect(await used()).toBe(0);
  });

  it('releases concurrently and never below zero', async () => {
    const reservation = await reserve(5);
    const release = (amount: number) =>
      db.withTenant(TENANT_A.id, (tx) => releaseQuota(tx, TENANT_A.id, { ...reservation, amount }));
    await Promise.all([release(2), release(2)]);
    expect(await used()).toBe(1);
    await release(9);
    expect(await used()).toBe(0);
  });

  it('keeps tenants separate', async () => {
    await reserve(5, TENANT_B.id);
    expect(await used(TENANT_A.id)).toBe(0);
    await expect(reserve(5, TENANT_A.id)).resolves.toMatchObject({ amount: 5 });
  });

  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects an amount of %s',
    async (amount) => {
      await expect(reserve(amount)).rejects.toThrow(RangeError);
    },
  );

  it('falls back to the plan tier when no override is set', async () => {
    await pg.ownerQuery(`update tenants set quotas_json = '{}', plan = 'pro'`);
    const usage = await db.withTenant(TENANT_A.id, (tx) =>
      getUsage(tx, TENANT_A.id, 'credentials'),
    );
    expect(usage.limit).toBe(PLAN_QUOTAS.pro.credentials);
  });
});
