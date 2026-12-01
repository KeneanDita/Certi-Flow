import { asc, inArray } from 'drizzle-orm';
import { jobs, type AppDb } from '@certiflow/db';
import type { Logger, Queues } from '@certiflow/platform';
import { every, forEachTenant } from './every.js';

export interface OutboxDeps {
  db: AppDb;
  queues: Queues;
}

/**
 * Sends a tenant's unfinished jobs to BullMQ under the row ID. Adding an ID that BullMQ still knows
 * does nothing, so repeating this is safe. Running rows are included so that work survives Redis
 * losing its data; runJob() ignores any that finished in the meantime.
 */
export async function dispatchTenant(deps: OutboxDeps, tenantId: string): Promise<number> {
  const pending = await deps.db.withTenant(tenantId, (tx) =>
    tx
      .select({ id: jobs.id, type: jobs.type })
      .from(jobs)
      .where(inArray(jobs.status, ['queued', 'running']))
      .orderBy(asc(jobs.createdAt))
      .limit(1_000),
  );
  for (const job of pending) await deps.queues.add(job.type, { jobId: job.id, tenantId });
  return pending.length;
}

export const startOutbox = (deps: OutboxDeps, log: Logger, intervalMs = 1_000) =>
  every(intervalMs, log, 'outbox', () =>
    forEachTenant(deps.db, log, 'outbox', (tenantId) => dispatchTenant(deps, tenantId)),
  );
