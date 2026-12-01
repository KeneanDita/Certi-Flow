import { z } from 'zod';
import { reissue } from '@certiflow/domain';
import { AppError } from '@certiflow/shared';
import type { JobHandler } from '../run-job.js';

const payloadSchema = z.object({ credentialId: z.uuid() });
// Already done by an earlier run or an admin, or impossible. Retrying would not help.
const SETTLED = ['already_revoked', 'holder_erased', 'not_found'];

/** Replaces a credential whose signing key was compromised. */
export function createReissueProcessor(): JobHandler {
  return async (job) => {
    const { credentialId } = payloadSchema.parse(job.payload);
    try {
      await job.withTenant((tx) =>
        reissue(tx, {
          tenantId: job.tenantId,
          credentialId,
          reason: 'Reissued: signing key replaced',
        }),
      );
    } catch (error) {
      if (!(error instanceof AppError) || !SETTLED.includes(error.code)) throw error;
    }
  };
}
