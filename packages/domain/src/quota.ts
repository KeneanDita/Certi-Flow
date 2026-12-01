import { and, eq, sql } from 'drizzle-orm';
import { tenants, usageCounters, type TenantTx } from '@certiflow/db';
import { AppError } from '@certiflow/shared';

export const METRICS = ['learners', 'credentials', 'storage_bytes', 'ai_tokens'] as const;
export type Metric = (typeof METRICS)[number];
export type Plan = 'free' | 'pro' | 'enterprise';

const GB = 1024 ** 3;
/** Simulated tiers (FR-031). `tenants.quotas_json` overrides single values. */
export const PLAN_QUOTAS: Record<Plan, Record<Metric, number>> = {
  free: { learners: 50, credentials: 50, storage_bytes: GB, ai_tokens: 200_000 },
  pro: { learners: 1_000, credentials: 2_000, storage_bytes: 20 * GB, ai_tokens: 5_000_000 },
  enterprise: {
    learners: 10_000,
    credentials: 50_000,
    storage_bytes: 200 * GB,
    ai_tokens: 50_000_000,
  },
};

/** Learners and storage are held; credentials and AI tokens are consumed per calendar month (UTC). */
const MONTHLY: ReadonlySet<Metric> = new Set<Metric>(['credentials', 'ai_tokens']);
export const periodOf = (metric: Metric, at = new Date()): string =>
  MONTHLY.has(metric) ? at.toISOString().slice(0, 7) : 'total';

export interface Reservation {
  metric: Metric;
  period: string;
  amount: number;
}

export class QuotaExceededError extends AppError {
  constructor(
    readonly metric: Metric,
    readonly limit: number,
    readonly used: number,
    readonly requested: number,
  ) {
    super(409, 'quota_exceeded', `The ${metric} limit of ${limit} has been reached.`, [
      { metric, limit, used, requested },
    ]);
  }
}

async function limitOf(tx: TenantTx, tenantId: string, metric: Metric): Promise<number> {
  const [tenant] = await tx
    .select({ plan: tenants.plan, quotas: tenants.quotasJson })
    .from(tenants)
    .where(eq(tenants.id, tenantId));
  if (!tenant) throw new Error('Quota requested outside its tenant');
  const override = tenant.quotas[metric];
  return typeof override === 'number' && override >= 0
    ? override
    : PLAN_QUOTAS[tenant.plan][metric];
}

const at = (tenantId: string, metric: Metric, period: string) =>
  and(
    eq(usageCounters.tenantId, tenantId),
    eq(usageCounters.metric, metric),
    eq(usageCounters.period, period),
  );

function checkAmount(amount: number) {
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new RangeError('Quota amounts must be positive integers');
  }
}

export async function getUsage(tx: TenantTx, tenantId: string, metric: Metric) {
  const [row] = await tx
    .select({ used: usageCounters.used })
    .from(usageCounters)
    .where(at(tenantId, metric, periodOf(metric)));
  return { used: row?.used ?? 0, limit: await limitOf(tx, tenantId, metric) };
}

/**
 * Reserves in the caller's transaction, or throws. The limit is checked by the UPDATE itself, so
 * concurrent reservations serialize on the counter row and cannot overshoot.
 */
export async function reserveQuota(
  tx: TenantTx,
  tenantId: string,
  metric: Metric,
  amount: number,
): Promise<Reservation> {
  checkAmount(amount);
  const period = periodOf(metric);
  const limit = await limitOf(tx, tenantId, metric);
  await tx.insert(usageCounters).values({ tenantId, metric, period }).onConflictDoNothing();
  const updated = await tx
    .update(usageCounters)
    .set({ used: sql`${usageCounters.used} + ${amount}` })
    .where(and(at(tenantId, metric, period), sql`${usageCounters.used} + ${amount} <= ${limit}`))
    .returning({ used: usageCounters.used });
  if (updated.length === 0) {
    const { used } = await getUsage(tx, tenantId, metric);
    throw new QuotaExceededError(metric, limit, used, amount);
  }
  return { metric, period, amount };
}

/** Returns a reservation to the period it came from, even if the month has since changed. */
export async function releaseQuota(
  tx: TenantTx,
  tenantId: string,
  reservation: Reservation,
): Promise<void> {
  checkAmount(reservation.amount);
  await tx
    .update(usageCounters)
    .set({ used: sql`greatest(${usageCounters.used} - ${reservation.amount}, 0)` })
    .where(at(tenantId, reservation.metric, reservation.period));
}
