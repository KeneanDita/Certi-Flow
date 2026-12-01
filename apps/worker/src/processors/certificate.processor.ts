import { createHash } from 'node:crypto';
import { and, eq, isNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { credentials, jobs, programs, tenants } from '@certiflow/db';
import { enqueueJob } from '@certiflow/domain';
import type { CertificateData } from '@certiflow/pdf';
import { newFileKey, type Storage } from '@certiflow/platform';
import { brandingSchema, verifyUrl, type SigningKeys } from '@certiflow/shared/credentials';
import type { JobHandler } from '../run-job.js';

export interface CertificateDeps {
  storage: Storage;
  renderer: { certificate(data: CertificateData): Promise<Uint8Array> };
  keys: SigningKeys;
  publicUrl: string;
}
const payloadSchema = z.object({
  credentialId: z.uuid(),
  fileKeys: z.array(z.string()).default([]),
});

/** Only formats the template accepts, judged by content rather than by name. */
function dataUri(bytes: Uint8Array): string {
  const head = Buffer.from(bytes.subarray(0, 4)).toString('hex');
  const type = head === '89504e47' ? 'png' : head.startsWith('ffd8ff') ? 'jpeg' : null;
  if (!type) throw new Error('Branding image is not PNG or JPEG');
  return `data:image/${type};base64,${Buffer.from(bytes).toString('base64')}`;
}

/**
 * Renders and stores one certificate. The file's key is recorded on the job before uploading, so a
 * crash cannot leave a file with someone's name that nothing refers to. If runs overlap, the first
 * to set file_key wins and the others delete their own file, so file_hash always matches the file.
 */
export function createCertificateProcessor(deps: CertificateDeps): JobHandler {
  const { storage, renderer, keys, publicUrl } = deps;
  return async (job) => {
    const { tenantId } = job;
    const { credentialId } = payloadSchema.parse(job.payload);
    const key = newFileKey(tenantId, 'pdf');

    const context = await job.withTenant(async (tx) => {
      const [row] = await tx
        .select({ credential: credentials, program: programs.title, tenant: tenants })
        .from(credentials)
        .innerJoin(programs, eq(programs.id, credentials.programId))
        .innerJoin(tenants, eq(tenants.id, credentials.tenantId))
        .where(eq(credentials.id, credentialId));
      if (!row || row.credential.fileKey || row.credential.status === 'revoked') return null;
      if (row.credential.holderName === null) return null; // erased
      await tx
        .update(jobs)
        .set({
          payloadJson: sql`jsonb_set(${jobs.payloadJson}, '{fileKeys}',
            coalesce(${jobs.payloadJson} -> 'fileKeys', '[]') || to_jsonb(${key}::text))`,
        })
        .where(eq(jobs.id, job.jobId));
      return { ...row, holderName: row.credential.holderName };
    });

    if (context) {
      const { credential, tenant } = context;
      const branding = brandingSchema.parse(tenant.brandingJson);
      const image = async (k: string | undefined) =>
        k === undefined ? undefined : dataUri(await storage.get(tenantId, k));
      const pdf = await renderer.certificate({
        publicId: credential.publicId,
        holderName: context.holderName,
        programTitle: context.program,
        issuer: branding.issuerName ?? tenant.name,
        issuedAt: credential.issuedAt,
        expiresAt: credential.expiresAt,
        verifyUrl: verifyUrl(publicUrl, credential.publicId, credential.keyVersion, keys),
        primaryColor: branding.primaryColor,
        wording: branding.wording,
        signerName: branding.signerName,
        logo: await image(branding.logoKey),
        signature: await image(branding.signatureKey),
      });
      await storage.put(tenantId, {
        key,
        body: pdf,
        contentType: 'application/pdf',
        extension: 'pdf',
      });
      await job.withTenant(async (tx) => {
        const won = await tx
          .update(credentials)
          .set({ fileKey: key, fileHash: createHash('sha256').update(pdf).digest('hex') })
          .where(
            and(
              eq(credentials.id, credentialId),
              isNull(credentials.fileKey),
              // Revoked or erased while rendering: the file must not be kept.
              ne(credentials.status, 'revoked'),
              eq(credentials.holderName, context.holderName),
            ),
          )
          .returning({ id: credentials.id });
        if (won.length === 0) return;
        await enqueueJob(tx, {
          tenantId,
          type: 'notify',
          key: `credential_issued:${credentialId}`,
          payload: {
            event: 'credential_issued',
            recipient: { userId: credential.userId },
            data: { programTitle: context.program },
          },
        });
      });
    }

    // Delete what earlier or losing runs left. An overlapping run that uploads later loses the
    // update above and then comes through here itself.
    const { stored, recorded } = await job.withTenant(async (tx) => {
      const [c] = await tx
        .select({ key: credentials.fileKey })
        .from(credentials)
        .where(eq(credentials.id, credentialId));
      const [j] = await tx
        .select({ payload: jobs.payloadJson })
        .from(jobs)
        .where(eq(jobs.id, job.jobId));
      return { stored: c?.key, recorded: payloadSchema.parse(j?.payload).fileKeys };
    });
    for (const k of recorded) if (k !== stored) await storage.remove(tenantId, k);
  };
}
