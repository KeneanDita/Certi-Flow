import { eq } from 'drizzle-orm';
import { credentials, users, type TenantTx } from '@certiflow/db';
import { AppError } from '@certiflow/shared';
import { effectiveStatus, newPublicId } from '@certiflow/shared/credentials';
import { writeAudit } from './audit.js';
import { activeKeyVersion, enqueueCertificate, TEMPLATE_VERSION } from './issuance.js';
import { lockForRevocation } from './revocation.js';

export interface ReissueInput {
  tenantId: string;
  credentialId: string;
  /** Corrects the learner's name first. */
  holderName?: string;
  reason?: string;
  actorId?: string | null;
  ipHash?: string | null;
}

/**
 * Revokes and replaces in the caller's transaction (R21). The replacement keeps the dates and uses
 * no quota, since it is the same award. Names are not audited: entries outlive erasure.
 */
export async function reissue(tx: TenantTx, input: ReissueInput) {
  const { tenantId, credentialId } = input;
  const old = await lockForRevocation(tx, tenantId, credentialId);
  const [user] = await tx.select().from(users).where(eq(users.id, old.userId));
  if (!user || user.status === 'deleted' || old.holderName === null) {
    throw new AppError(
      409,
      'holder_erased',
      'The holder’s data was erased, so this cannot be reissued.',
    );
  }
  if (input.holderName) {
    await tx.update(users).set({ name: input.holderName }).where(eq(users.id, user.id));
  }
  // Revoked before inserting: an attempt may have only one credential that is not revoked.
  await tx
    .update(credentials)
    .set({ status: 'revoked', revokedAt: new Date(), revokeReason: input.reason ?? 'Reissued' })
    .where(eq(credentials.id, old.id));
  const [next] = await tx
    .insert(credentials)
    .values({
      tenantId,
      publicId: newPublicId(),
      userId: old.userId,
      programId: old.programId,
      attemptId: old.attemptId,
      holderName: input.holderName ?? user.name,
      status: effectiveStatus(old),
      issuedAt: old.issuedAt,
      expiresAt: old.expiresAt,
      keyVersion: await activeKeyVersion(tx),
      templateVersion: TEMPLATE_VERSION,
      previousCredentialId: old.id,
    })
    .returning({ id: credentials.id });
  if (!next) throw new Error('Replacement was not created');
  await writeAudit(tx, {
    tenantId,
    actorId: input.actorId,
    action: 'credential.reissue',
    targetType: 'credential',
    targetId: old.id,
    metadata: { replacementId: next.id, nameCorrected: input.holderName !== undefined },
    ipHash: input.ipHash,
  });
  const jobId = await enqueueCertificate(tx, tenantId, next.id);
  return { credentialId: next.id, jobId };
}
