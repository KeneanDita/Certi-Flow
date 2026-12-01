import { z } from 'zod';

export const DEFAULT_COLOR = '#1d4ed8';

/** What certificates and verification read from tenants.branding_json. US2 adds the editor. */
export const brandingSchema = z.object({
  issuerName: z.string().min(1).max(120).optional().catch(undefined),
  primaryColor: z
    .string()
    .regex(/^#[0-9a-f]{6}$/i)
    .catch(DEFAULT_COLOR),
  namePolicy: z.enum(['full', 'masked']).catch('full'),
  signerName: z.string().max(120).optional().catch(undefined),
  wording: z.string().min(1).max(300).catch('has successfully completed'),
  logoKey: z.string().optional().catch(undefined),
  signatureKey: z.string().optional().catch(undefined),
});
export type Branding = z.infer<typeof brandingSchema>;
