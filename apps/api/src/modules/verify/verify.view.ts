import { createHash } from 'node:crypto';
import type { AppError } from '@certiflow/shared';
import type { VerifiedCredential } from './verify.service.js';

const CSS = `
*{box-sizing:border-box}body{margin:0;font:1rem/1.5 system-ui,sans-serif;color:#111827;background:#f3f4f6}
main{max-width:34rem;margin:0 auto;padding:1rem}section{background:#fff;border-radius:.5rem;padding:1.25rem;margin-bottom:1rem}
h1{font-size:1.75rem;margin:0}.status{border-left:.5rem solid}.good{border-color:#15803d}.good h1{color:#166534}
.bad{border-color:#b91c1c}.bad h1{color:#991b1b}.warn{border-color:#b45309}.warn h1{color:#92400e}
.note{background:#fef3c7;color:#78350f;padding:.75rem;border-radius:.25rem}
dl{margin:0}dt{color:#4b5563;font-size:.875rem}dd{margin:0 0 .75rem;font-weight:600;overflow-wrap:anywhere}
h2{font-size:1.125rem;margin:0 0 .5rem}label{display:block;font-weight:600}input{display:block;width:100%;font:inherit;padding:.5rem;margin:.25rem 0 .75rem;border:1px solid #6b7280;border-radius:.25rem}
button{font:inherit;font-weight:600;padding:.625rem 1rem;border:0;border-radius:.25rem;background:#1d4ed8;color:#fff}
:focus-visible{outline:3px solid #1d4ed8;outline-offset:2px}`;

/** No scripts, no images, no other origins: only this stylesheet and forms back to this site. */
export const PAGE_CSP = [
  "default-src 'none'",
  `style-src 'sha256-${createHash('sha256').update(CSS).digest('base64')}'`,
  "form-action 'self'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join('; ');

const escape = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c,
  );
const date = (iso: string) =>
  `<time datetime="${escape(iso)}">${new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(iso))}</time>`;

const page = (title: string, body: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escape(title)} · CertiFlow</title><style>${CSS}</style></head><body><main>${body}</main></body></html>`;

const WORDS = {
  valid: ['Valid', 'good', 'This credential is current.'],
  expired: ['Expired', 'warn', 'This credential is genuine but is no longer current.'],
  revoked: ['Revoked', 'bad', 'The issuer has withdrawn this credential. Do not rely on it.'],
} as const;

const status = (c: VerifiedCredential) => {
  const [word, tone, meaning] = WORDS[c.status];
  return `<section class="status ${tone}"><h1>${word}</h1><p>${meaning}</p></section>`;
};

const details = (c: VerifiedCredential) => `<section><h2>Details</h2><dl>
<dt>Name</dt><dd>${c.holderName === null ? 'Not shown' : escape(c.holderName)}</dd>
<dt>Program</dt><dd>${escape(c.program)}</dd>
<dt>Issuer</dt><dd>${escape(c.issuer)}</dd>
<dt>Issued</dt><dd>${date(c.issuedAt)}</dd>
${c.expiresAt ? `<dt>Expiry date</dt><dd>${date(c.expiresAt)}</dd>` : ''}
<dt>Credential ID</dt><dd>${escape(c.credentialId)}</dd>
</dl><p>Check that these details match the document you were given.</p></section>`;

/** `sig` is present only for signed links. */
export const statusPage = (c: VerifiedCredential, sig?: string) =>
  page(
    WORDS[c.status][0],
    c.linkVerified
      ? `${status(c)}${details(c)}<section><h2>Check the file</h2>
<form method="post" enctype="multipart/form-data" action="/api/v1/public/verify/${encodeURIComponent(c.credentialId)}/file-check?sig=${encodeURIComponent(sig ?? '')}">
<label for="file">PDF certificate, up to 25 MB</label><input id="file" name="file" type="file" accept="application/pdf" required>
<button>Confirm it is unaltered</button></form></section>`
      : `${status(c)}<p class="note"><strong>Looked up by ID.</strong> No link was verified, so this does not show that a document you were given is genuine. Scan its QR code to check that.</p>${details(c)}`,
  );

export const filePage = (c: VerifiedCredential & { matches: boolean }) =>
  page(
    WORDS[c.status][0],
    `${status(c)}<section class="status ${c.matches ? 'good' : 'bad'}"><h2>${
      c.matches
        ? 'The file matches the issued file.'
        : 'The file is not the issued file. It may have been altered.'
    }</h2></section>${details(c)}`,
  );

const form = `<section><h1>Look up a credential</h1><p>Scanning the QR code is more reliable: typing an ID does not check that a document is genuine.</p>
<form method="get" action="/verify"><label for="id">Credential ID</label>
<input id="id" name="id" required maxlength="64" autocomplete="off" autocapitalize="characters" placeholder="CF-2026-XXXX-XXXX-XXXX-XXXX"><button>Look up</button></form></section>`;

export const lookupPage = () => page('Look up a credential', form);

const HEADINGS: Record<string, string> = {
  not_verified: 'This credential cannot be verified',
  not_found: 'Credential not found',
  unavailable: 'Temporarily unavailable',
};
export const problemPage = (error: AppError) =>
  page(
    HEADINGS[error.code] ?? 'Something went wrong',
    `<section class="status warn"><h1>${HEADINGS[error.code] ?? 'Something went wrong'}</h1><p>${escape(error.message)}</p></section>${
      error.code === 'not_found' ? form : ''
    }`,
  );
