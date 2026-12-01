import { asc, eq } from 'drizzle-orm';
import { attempts } from '@certiflow/db';
import { issueForAttempt } from '@certiflow/domain';
import { AppError } from '@certiflow/shared';
import type { Sweep } from './every.js';

/** Issues results held for quota, oldest first, each in its own transaction, until quota runs out. */
export const issueHeld: Sweep = async ({ db }, tenantId) => {
  const held = await db.withTenant(tenantId, (tx) =>
    tx
      .select({ id: attempts.id })
      .from(attempts)
      .where(eq(attempts.issuanceState, 'held_quota'))
      .orderBy(asc(attempts.submittedAt))
      .limit(500),
  );
  for (const { id } of held) {
    try {
      const { outcome } = await db.withTenant(tenantId, (tx) =>
        issueForAttempt(tx, { tenantId, attemptId: id, trigger: 'held' }),
      );
      if (outcome === 'held_quota') return;
    } catch (error) {
      // No longer eligible, such as an erased learner. It must not block the rest.
      if (!(error instanceof AppError)) throw error;
    }
  }
};
