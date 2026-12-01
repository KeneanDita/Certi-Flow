import { createHash } from 'node:crypto';
import { jobs, type TenantTx } from '@certiflow/db';

/** Job types double as queue names. Stories add theirs here. */
export const JOB_TYPES = ['notify', 'certificate', 'reissue'] as const;
export type JobType = (typeof JOB_TYPES)[number];

export interface NewJob {
  tenantId: string;
  type: JobType;
  payload: Record<string, unknown>;
  /** Work with the same tenant, type, and key is only ever queued once. */
  key?: string;
}

/** A stable UUID for keyed work, so the primary key itself rejects duplicates. */
export function jobIdFor(tenantId: string, type: JobType, key: string): string {
  const h = createHash('sha256').update(`${tenantId}:${type}:${key}`).digest('hex');
  const variant = ((parseInt(h.charAt(16), 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/**
 * The only way to create background work (R26). The row commits or rolls back with the work that
 * needs it; apps/worker/src/schedules/outbox.ts then sends it to BullMQ under the row's ID.
 */
export async function enqueueJob(tx: TenantTx, job: NewJob): Promise<string> {
  const id = job.key === undefined ? undefined : jobIdFor(job.tenantId, job.type, job.key);
  const [row] = await tx
    .insert(jobs)
    .values({ id, tenantId: job.tenantId, type: job.type, payloadJson: job.payload })
    .onConflictDoNothing({ target: jobs.id })
    .returning({ id: jobs.id });
  const result = row?.id ?? id;
  if (!result) throw new Error('Job was not created');
  return result;
}
