import { createHmac } from 'node:crypto';
import { auditLogs, type PlatformTx, type TenantTx } from '@certiflow/db';

/** Every FR-032 action. Stories add theirs here so that names stay consistent. */
export type AuditAction =
  | 'auth.login'
  | 'auth.login_failed'
  | 'auth.locked_out'
  | 'auth.logout'
  | 'auth.token_reuse'
  | 'role.change'
  | 'tenant.create'
  | 'credential.issue'
  | 'credential.reissue'
  | 'credential.revoke'
  | 'key.rotate'
  | 'key.retire';

export interface AuditEntry {
  tenantId: string | null;
  actorId?: string | null;
  action: AuditAction;
  targetType: string;
  targetId?: string | null;
  metadata?: Record<string, unknown>;
  ipHash?: string | null;
}

/** Keyed, so the small IPv4 space cannot be reversed by hashing every address. */
export const hashIp = (ip: string, key: string): string =>
  createHmac('sha256', key).update(ip).digest('hex');

const SECRET_KEY = /pass(word|phrase)?|secret|token|authorization|cookie|api_?key|otp|signature/i;

export function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Date) return value.toISOString();
  return Object.fromEntries(
    Object.entries(value).map(([key, inner]) => [
      key,
      SECRET_KEY.test(key) ? '[redacted]' : redact(inner),
    ]),
  );
}

/** Appends an entry in the caller's transaction, so the action and its record commit together. */
export async function writeAudit(tx: TenantTx | PlatformTx, entry: AuditEntry): Promise<void> {
  await tx.insert(auditLogs).values({
    tenantId: entry.tenantId,
    actorId: entry.actorId ?? null,
    action: entry.action,
    targetType: entry.targetType,
    targetId: entry.targetId ?? null,
    metadataJson: redact(entry.metadata ?? {}) as Record<string, unknown>,
    ipHash: entry.ipHash ?? null,
  });
}
