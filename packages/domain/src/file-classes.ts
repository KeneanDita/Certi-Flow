import { and, eq, sql } from 'drizzle-orm';
import { credentials, jobs, type TenantTx } from '@certiflow/db';

/**
 * Every kind of stored file that contains personal data. Erasure (R25, T088) deletes what these
 * return, so any story that stores such files must add its class here.
 */
export interface FileClass {
  name: string;
  keysFor(tx: TenantTx, tenantId: string, userId: string): Promise<string[]>;
}

const certificates: FileClass = {
  name: 'certificates',
  async keysFor(tx, tenantId, userId) {
    const mine = and(eq(credentials.tenantId, tenantId), eq(credentials.userId, userId));
    const stored = await tx.select({ key: credentials.fileKey }).from(credentials).where(mine);
    // Keys recorded before an upload that may or may not have finished.
    const started = await tx
      .select({ payload: jobs.payloadJson })
      .from(jobs)
      .innerJoin(credentials, sql`${credentials.id}::text = ${jobs.payloadJson} ->> 'credentialId'`)
      .where(and(mine, eq(jobs.type, 'certificate')));
    const keys = [
      ...stored.map((r) => r.key),
      ...started.flatMap((r) => (r.payload.fileKeys as string[] | undefined) ?? []),
    ];
    return [...new Set(keys.filter((k): k is string => k !== null))];
  },
};

export const FILE_CLASSES: readonly FileClass[] = [certificates];
