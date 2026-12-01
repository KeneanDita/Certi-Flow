import { and, eq, ne } from 'drizzle-orm';
import {
  attempts,
  credentials,
  enrollments,
  modules,
  programs,
  signingKeys,
  users,
  type IssuanceState,
  type TenantTx,
} from '@certiflow/db';
import { AppError, notFound } from '@certiflow/shared';
import { addMonths, newPublicId } from '@certiflow/shared/credentials';
import { writeAudit } from './audit.js';
import { enqueueJob } from './outbox.js';
import { QuotaExceededError, reserveQuota, type Reservation } from './quota.js';

export const TEMPLATE_VERSION = 1;

export interface IssueInput {
  tenantId: string;
  attemptId: string;
  /** auto: on finalization. manual: an admin confirmed. held: the quota sweep, after either. */
  trigger: 'auto' | 'manual' | 'held';
  actorId?: string | null;
  ipHash?: string | null;
  /** A batch reserves once for all its items (R27). */
  reservation?: Reservation;
}
export type IssueResult =
  | { outcome: 'issued'; credentialId: string }
  | { outcome: 'awaiting_admin' }
  | { outcome: 'held_quota' };

const notEligible = (why: string) =>
  new AppError(409, 'not_eligible', `A credential cannot be issued: ${why}.`);

export async function activeKeyVersion(tx: TenantTx): Promise<number> {
  const [key] = await tx
    .select({ version: signingKeys.version })
    .from(signingKeys)
    .where(eq(signingKeys.state, 'active'));
  if (!key) throw new Error('No active signing key');
  return key.version;
}

/** Keyed by credential and template, so one certificate is rendered however often this is called. */
export const enqueueCertificate = (
  tx: TenantTx,
  tenantId: string,
  credentialId: string,
  templateVersion = TEMPLATE_VERSION,
) =>
  enqueueJob(tx, {
    tenantId,
    type: 'certificate',
    key: `${credentialId}:${templateVersion}`,
    payload: { credentialId },
  });

/**
 * The one path to a credential (R23). Runs in the caller's transaction and locks the attempt, so
 * repeating or racing it returns the same credential.
 */
export async function issueForAttempt(tx: TenantTx, input: IssueInput): Promise<IssueResult> {
  const { tenantId, attemptId } = input;
  const [attempt] = await tx
    .select()
    .from(attempts)
    .where(and(eq(attempts.tenantId, tenantId), eq(attempts.id, attemptId)))
    .for('update');
  if (!attempt) throw notFound();

  if (attempt.issuanceState === 'issued') {
    const [existing] = await tx
      .select({ id: credentials.id })
      .from(credentials)
      .where(and(eq(credentials.attemptId, attemptId), ne(credentials.status, 'revoked')));
    if (existing) return { outcome: 'issued', credentialId: existing.id };
    throw new AppError(409, 'already_issued', 'This result’s credential was issued and revoked.');
  }

  const [context] = await tx
    .select({ enrollment: enrollments, program: programs, user: users })
    .from(enrollments)
    .innerJoin(programs, eq(programs.id, enrollments.programId))
    .innerJoin(users, eq(users.id, enrollments.userId))
    .where(eq(enrollments.id, attempt.enrollmentId));
  if (!context) throw notFound();
  const { enrollment, program, user } = context;

  if (attempt.status !== 'finalized') throw notEligible('the result is not final');
  if (attempt.passed !== true) throw notEligible('the result is not a pass');
  if (user.status === 'deleted') throw notEligible('the account was erased');
  const required = await tx
    .select({ id: modules.id })
    .from(modules)
    .where(eq(modules.programId, program.id));
  const completed = new Set(enrollment.progressJson.completedModuleIds ?? []);
  if (!required.every((m) => completed.has(m.id))) throw notEligible('a module is not complete');

  const setState = (issuanceState: IssuanceState) =>
    tx.update(attempts).set({ issuanceState }).where(eq(attempts.id, attemptId));

  if (program.issuanceMode === 'manual' && input.trigger === 'auto') {
    // A result an admin already confirmed stays held rather than asking again.
    if (attempt.issuanceState === 'held_quota') return { outcome: 'held_quota' };
    await setState('awaiting_admin');
    return { outcome: 'awaiting_admin' };
  }

  if (input.reservation) {
    if (input.reservation.metric !== 'credentials') throw new Error('Wrong reservation');
  } else {
    try {
      await reserveQuota(tx, tenantId, 'credentials', 1);
    } catch (error) {
      if (!(error instanceof QuotaExceededError)) throw error;
      await setState('held_quota'); // the result stands (FR-019)
      return { outcome: 'held_quota' };
    }
  }

  const issuedAt = new Date();
  const [credential] = await tx
    .insert(credentials)
    .values({
      tenantId,
      publicId: newPublicId(issuedAt),
      userId: user.id,
      programId: program.id,
      attemptId,
      holderName: user.name,
      issuedAt,
      expiresAt: program.validityMonths ? addMonths(issuedAt, program.validityMonths) : null,
      keyVersion: await activeKeyVersion(tx),
      templateVersion: TEMPLATE_VERSION,
    })
    .returning({ id: credentials.id });
  if (!credential) throw new Error('Credential was not created');
  await setState('issued');
  await writeAudit(tx, {
    tenantId,
    actorId: input.actorId,
    action: 'credential.issue',
    targetType: 'credential',
    targetId: credential.id,
    metadata: { attemptId, programId: program.id, trigger: input.trigger },
    ipHash: input.ipHash,
  });
  await enqueueCertificate(tx, tenantId, credential.id);
  return { outcome: 'issued', credentialId: credential.id };
}
