import { and, eq, gt, lte, sql } from 'drizzle-orm';
import { credentials, programs } from '@certiflow/db';
import { enqueueJob } from '@certiflow/domain';
import { REMINDER_DAYS, reminderDue } from '@certiflow/shared/credentials';
import type { Sweep } from './every.js';

const DAY = 86_400_000;

/**
 * Updates stored status and sends reminders. Verification does not depend on this (R10). Reminders
 * are keyed by attempt, which a reissue keeps, so each point is sent once per award.
 */
export const expireAndRemind: Sweep = async ({ db }, tenantId) => {
  await db.withTenant(tenantId, async (tx) => {
    await tx
      .update(credentials)
      .set({ status: 'expired' })
      .where(and(eq(credentials.status, 'valid'), lte(credentials.expiresAt, sql`now()`)));
    const now = new Date();
    const horizon = new Date(now.getTime() + Math.max(...REMINDER_DAYS) * DAY);
    const soon = await tx
      .select({ credential: credentials, programTitle: programs.title })
      .from(credentials)
      .innerJoin(programs, eq(programs.id, credentials.programId))
      .where(
        and(
          eq(credentials.status, 'valid'),
          gt(credentials.expiresAt, now),
          lte(credentials.expiresAt, horizon),
        ),
      );
    for (const { credential, programTitle } of soon) {
      const { expiresAt, issuedAt, attemptId, userId } = credential;
      if (!expiresAt) continue;
      const point = reminderDue({ issuedAt, expiresAt }, now);
      if (point === null) continue;
      await enqueueJob(tx, {
        tenantId,
        type: 'notify',
        key: `credential_expiring:${attemptId}:${point}`,
        payload: {
          event: 'credential_expiring',
          recipient: { userId },
          data: { programTitle, days: Math.ceil((expiresAt.getTime() - now.getTime()) / DAY) },
        },
      });
    }
  });
};
