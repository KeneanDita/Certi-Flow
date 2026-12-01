import { z } from 'zod';
import { parseSigningKeys } from './credentials/signing-keys.js';

const secret = z.string().min(32, 'must be at least 32 characters');
const url = (protocol: RegExp) => z.url({ protocol });
const count = (fallback: number) => z.coerce.number().int().positive().default(fallback);

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'silent']).default('info'),
    PORT: z.coerce.number().int().min(0).max(65535).default(3000),
    BASE_DOMAIN: z.string().min(1),
    WEB_ORIGIN: url(/^https?$/),
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(0),

    DATABASE_APP_URL: url(/^postgres(ql)?$/),
    DATABASE_PLATFORM_URL: url(/^postgres(ql)?$/),
    DATABASE_VERIFIER_URL: url(/^postgres(ql)?$/),
    REDIS_URL: url(/^rediss?$/),

    S3_ENDPOINT: url(/^https?$/),
    S3_REGION: z.string().min(1),
    S3_BUCKET: z.string().min(1),
    S3_ACCESS_KEY: z.string().min(1),
    S3_SECRET_KEY: z.string().min(1),

    SMTP_URL: url(/^smtps?$/),
    MAIL_FROM: z.string().min(3),

    /** Credential signing secrets, as version:secret pairs separated by commas. */
    SIGNING_KEYS: z.string().superRefine((value, ctx) => {
      try {
        parseSigningKeys(value);
      } catch (error) {
        ctx.addIssue({ code: 'custom', message: (error as Error).message });
      }
    }),
    /** Where /v/{id} is served. Printed in QR codes, so it must not change. */
    PUBLIC_URL: url(/^https?$/),

    JWT_SECRET: secret,
    CSRF_SECRET: secret,
    IP_HASH_KEY: secret,

    RATE_LIMIT_AUTH: count(10),
    RATE_LIMIT_VERIFICATION: count(60),
    RATE_LIMIT_LOOKUP: count(20),
    RATE_LIMIT_UPLOAD: count(20),
    RATE_LIMIT_AI: count(10),
    LOCKOUT_THRESHOLD: count(5),
    LOCKOUT_SECONDS: count(900),

    OTEL_EXPORTER_OTLP_ENDPOINT: z
      .literal('')
      .transform(() => undefined)
      .or(url(/^https?$/))
      .optional(),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV !== 'production') return;
    for (const [key, value] of Object.entries(env)) {
      if (typeof value === 'string' && value.includes('local-only')) {
        ctx.addIssue({ code: 'custom', path: [key], message: 'is a local-only value' });
      }
    }
    for (const key of ['WEB_ORIGIN', 'PUBLIC_URL'] as const) {
      if (!env[key].startsWith('https:')) {
        ctx.addIssue({ code: 'custom', path: [key], message: 'must use https' });
      }
    }
    if (new Set([env.JWT_SECRET, env.CSRF_SECRET, env.IP_HASH_KEY]).size !== 3) {
      ctx.addIssue({ code: 'custom', path: ['JWT_SECRET'], message: 'keys must differ' });
    }
  });
export type Env = z.infer<typeof envSchema>;

/** Throws naming each bad variable. Values never appear in the message. */
export function loadEnv(source: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source);
  if (result.success) return result.data;
  const problems = result.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
  throw new Error(`Invalid environment:\n${problems.join('\n')}`);
}

export const storageConfig = (env: Env) => ({
  endpoint: env.S3_ENDPOINT,
  region: env.S3_REGION,
  bucket: env.S3_BUCKET,
  accessKey: env.S3_ACCESS_KEY,
  secretKey: env.S3_SECRET_KEY,
});
