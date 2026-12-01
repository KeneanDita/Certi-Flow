import { and, eq, sql } from 'drizzle-orm';
import { jobs, type AppDb, type TenantTx } from '@certiflow/db';
import { MAX_ATTEMPTS, measured, type JobRef } from '@certiflow/platform';

export interface JobContext {
  jobId: string;
  tenantId: string;
  type: string;
  payload: Record<string, unknown>;
  withTenant: <T>(fn: (tx: TenantTx) => Promise<T>) => Promise<T>;
}
export type JobHandler = (job: JobContext) => Promise<void>;

/** Errors are stored without stack traces and shown to admins, so keep them short. */
const describe = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).slice(0, 500);

/**
 * The only way a processor runs. It loads the row under the tenant's RLS, so a forged or mismatched
 * tenant ID finds nothing, and records queued -> running -> completed | queued (retry) | failed.
 * Delivery is at least once; a row already completed or failed is not run again.
 */
export async function runJob(
  { db }: { db: AppDb },
  ref: JobRef,
  handler: JobHandler,
): Promise<void> {
  const mine = eq(jobs.id, ref.jobId);
  const claimed = await db.withTenant(ref.tenantId, async (tx) => {
    const [row] = await tx
      .update(jobs)
      .set({ status: 'running', attempts: sql`${jobs.attempts} + 1` })
      .where(
        and(
          mine,
          sql`${jobs.status} in ('queued', 'running')`,
          sql`${jobs.attempts} < ${MAX_ATTEMPTS}`,
        ),
      )
      .returning();
    if (row) return row;
    // A worker that died during its last attempt leaves the row running: close it as failed.
    await tx
      .update(jobs)
      .set({ status: 'failed', error: 'Interrupted too many times', finishedAt: new Date() })
      .where(and(mine, eq(jobs.status, 'running')));
    return null;
  });
  if (!claimed) return;

  const finish = (values: Partial<typeof jobs.$inferInsert>) =>
    db.withTenant(ref.tenantId, (tx) =>
      tx
        .update(jobs)
        .set(values)
        .where(and(mine, eq(jobs.status, 'running'))),
    );
  try {
    await measured('job', claimed.type, {}, () =>
      handler({
        jobId: claimed.id,
        tenantId: ref.tenantId,
        type: claimed.type,
        payload: claimed.payloadJson,
        withTenant: (fn) => db.withTenant(ref.tenantId, fn),
      }),
    );
  } catch (error) {
    const dead = claimed.attempts >= MAX_ATTEMPTS;
    await finish({
      status: dead ? 'failed' : 'queued',
      error: describe(error),
      finishedAt: dead ? new Date() : null,
    });
    throw error; // BullMQ schedules the retry or dead-letters
  }
  await finish({ status: 'completed', error: null, finishedAt: new Date() });
}
