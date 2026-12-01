export const CREDENTIAL_STATUSES = ['valid', 'expired', 'revoked'] as const;
export type CredentialStatus = (typeof CREDENTIAL_STATUSES)[number];

/** The status now (R10). Revoked wins; expiry does not wait for the daily job. */
export function effectiveStatus(
  credential: { status: CredentialStatus; expiresAt: Date | null },
  now = new Date(),
): CredentialStatus {
  if (credential.status !== 'valid') return credential.status;
  return credential.expiresAt && credential.expiresAt <= now ? 'expired' : 'valid';
}

const NEXT: Record<CredentialStatus, CredentialStatus[]> = {
  valid: ['expired', 'revoked'],
  expired: ['revoked'],
  revoked: [],
};
export const canTransition = (from: CredentialStatus, to: CredentialStatus): boolean =>
  NEXT[from].includes(to);

/** Calendar months in UTC, clamped to the end of shorter months. */
export function addMonths(from: Date, months: number): Date {
  const result = new Date(from);
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months);
  const days = new Date(
    Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0),
  ).getUTCDate();
  result.setUTCDate(Math.min(from.getUTCDate(), days));
  return result;
}

export const REMINDER_DAYS = [7, 30, 60] as const;
export type ReminderPoint = (typeof REMINDER_DAYS)[number];

/** The reminder point a credential is in, ignoring points that passed before it was issued. */
export function reminderDue(
  credential: { issuedAt: Date; expiresAt: Date },
  now = new Date(),
): ReminderPoint | null {
  const day = 86_400_000;
  const left = credential.expiresAt.getTime() - now.getTime();
  if (left <= 0) return null;
  const point = REMINDER_DAYS.find((days) => left <= days * day);
  if (!point) return null;
  return credential.expiresAt.getTime() - point * day >= credential.issuedAt.getTime()
    ? point
    : null;
}
