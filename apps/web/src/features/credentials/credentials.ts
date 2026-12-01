import type { Api } from '../../app/api.js';

export type Status = 'valid' | 'expired' | 'revoked';
export interface Credential {
  id: string;
  publicId: string;
  programTitle: string;
  holderName: string | null;
  status: Status;
  issuedAt: string;
  expiresAt: string | null;
  revokeReason: string | null;
  fileReady: boolean;
  verifyUrl: string | null;
}
export interface Waiting {
  id: string;
  holderName: string;
  programTitle: string;
  score: number | null;
  issuanceState: 'awaiting_admin' | 'held_quota';
}
export interface Paged<T> {
  items: T[];
  nextCursor: string | null;
}

export const STATUS_LABEL: Record<Status, string> = {
  valid: 'Valid',
  expired: 'Expired',
  revoked: 'Revoked',
};
export const formatDate = (iso: string | null) =>
  iso
    ? new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' }).format(
        new Date(iso),
      )
    : 'Does not expire';

/** The link lasts 5 minutes, so it is requested only when used. */
export async function download(api: Api, id: string): Promise<void> {
  const { url } = await api.get<{ url: string }>(`/credentials/${id}/download`);
  window.location.assign(url); // served as an attachment, so the page stays
}
/** Polls while a certificate is being prepared. */
export const pollWhilePreparing = (items: Credential[] | undefined) =>
  items?.some((c) => !c.fileReady && c.status !== 'revoked') ? 2_000 : false;
