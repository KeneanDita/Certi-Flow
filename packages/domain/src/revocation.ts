import { and, eq } from 'drizzle-orm';
import { credentials, programs, type TenantTx } from '@certiflow/db';
import { AppError, notFound } from '@certiflow/shared';
import { canTransition } from '@certiflow/shared/credentials';
import { writeAudit } from './audit.js';
import { enqueueJob } from './outbox.js';

export interface RevokeInput {
  tenantId: string;
  credentialId: string;
  /** Private to the tenant: stored on the credential, and nowhere else. */
  reason: string;
  actorId: string;
  ipHash?: string | null;
}

/** Locks the credential. A revoked one cannot be revoked or reissued again. */
export async function lockForRevocation(tx: TenantTx, tenantId: string, credentialId: string) {
  const [credential] = await tx
    .select()
    .from(credentials)
    .where(and(eq(credentials.tenantId, tenantId), eq(credentials.id, credentialId)))
    .for('update');
  if (!credential) throw notFound();
  if (!canTransition(credential.status, 'revoked')) {
    throw new AppError(409, 'already_revoked', 'This credential is already revoked.');
  }
  return credential;
}

export async function revoke(tx: TenantTx, input: RevokeInput): Promise<void> {
  const { tenantId, credentialId, reason } = input;
  const credential = await lockForRevocation(tx, tenantId, credentialId);
  await tx
    .update(credentials)
    .set({ status: 'revoked', revokedAt: new Date(), revokeReason: reason })
    .where(eq(credentials.id, credentialId));
  await writeAudit(tx, {
    tenantId,
    actorId: input.actorId,
    action: 'credential.revoke',
    targetType: 'credential',
    targetId: credentialId,
    metadata: { before: credential.status, after: 'revoked' },
    ipHash: input.ipHash,
  });
  const [program] = await tx
    .select({ title: programs.title })
    .from(programs)
    .where(eq(programs.id, credential.programId));
  await enqueueJob(tx, {
    tenantId,
    type: 'notify',
    key: `credential_revoked:${credentialId}`,
    payload: {
      event: 'credential_revoked',
      recipient: { userId: credential.userId },
      data: { programTitle: program?.title ?? '' },
    },
  });
}
