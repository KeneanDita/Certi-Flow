import { and, isNull, ne } from 'drizzle-orm';
import { credentials } from '@certiflow/db';
import { enqueueCertificate, queueCompromisedReissues } from '@certiflow/domain';
import type { Sweep } from './every.js';

/**
 * Safety net: re-creates any certificate or compromise-reissue job that should exist. Job IDs derive
 * from the credential, so work that is already queued, done, or dead-lettered is not repeated.
 */
export const reconcileCertificates: Sweep = async ({ db }, tenantId) => {
  await db.withTenant(tenantId, async (tx) => {
    const missing = await tx
      .select({ id: credentials.id, template: credentials.templateVersion })
      .from(credentials)
      .where(and(isNull(credentials.fileKey), ne(credentials.status, 'revoked')));
    for (const c of missing) await enqueueCertificate(tx, tenantId, c.id, c.template);
    await queueCompromisedReissues(tx, tenantId);
  });
};
