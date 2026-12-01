import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { qrSvg } from './qr.js';

export interface CertificateData {
  publicId: string;
  holderName: string;
  programTitle: string;
  issuer: string;
  issuedAt: Date;
  expiresAt: Date | null;
  verifyUrl: string;
  primaryColor: string;
  wording: string;
  signerName?: string | undefined;
  /** PNG or JPEG data URIs. */
  logo?: string | undefined;
  signature?: string | undefined;
}

const escape = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c,
  );
const date = (value: Date) =>
  new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' }).format(value);
/** Shrinks long text so that nothing is cut off and the page never overflows. */
const size = (text: string, max: number, fits: number, min: number) =>
  `${Math.max(min, Math.min(max, (max * fits) / Math.max(text.length, 1))).toFixed(1)}pt`;

const image = (uri: string | undefined, alt: string) => {
  if (uri === undefined) return '';
  if (!/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+=*$/.test(uri)) {
    throw new Error('Unsupported image');
  }
  return `<img src="${uri}" alt="${alt}">`;
};

/** Embedded, so output does not depend on the machine's fonts. */
async function loadFonts(): Promise<string> {
  const require = createRequire(import.meta.url);
  const faces = [];
  for (const [family, pkg, weights, subsets] of [
    ['CfSerif', 'source-serif-4', [600], ['latin', 'latin-ext', 'cyrillic', 'greek']],
    ['CfSans', 'inter', [400, 600], ['latin', 'latin-ext', 'cyrillic', 'greek']],
  ] as const) {
    for (const weight of weights) {
      const css = await readFile(require.resolve(`@fontsource/${pkg}/${weight}.css`), 'utf8');
      for (const subset of subsets) {
        const file = `${pkg}-${subset}-${weight}-normal.woff2`;
        const block = css.split('@font-face').find((b) => b.includes(`/${file}`));
        const range = /unicode-range:\s*([^;}]+)/.exec(block ?? '')?.[1];
        if (!range) continue;
        const data = await readFile(require.resolve(`@fontsource/${pkg}/files/${file}`), 'base64');
        faces.push(
          `@font-face{font-family:${family};font-weight:${weight};unicode-range:${range};` +
            `src:url(data:font/woff2;base64,${data}) format('woff2')}`,
        );
      }
    }
  }
  return faces.join('\n');
}

let cached: Promise<[template: string, fonts: string]> | undefined;
const assets = () =>
  (cached ??= Promise.all([
    readFile(new URL('../templates/certificate/v1.html', import.meta.url), 'utf8'),
    loadFonts(),
  ]));

export async function buildCertificate(data: CertificateData): Promise<string> {
  const [template, fonts] = await assets();
  const text: Record<string, string> = {
    holderName: data.holderName,
    programTitle: data.programTitle,
    issuer: data.issuer,
    wording: data.wording,
    issued: date(data.issuedAt),
    publicId: data.publicId,
    signerName: data.signerName ?? '',
    verifyAt: `${new URL(data.verifyUrl).host}/verify`,
    nameSize: size(data.holderName, 40, 26, 15),
    titleSize: size(data.programTitle, 24, 44, 11),
    issuerSize: size(data.issuer, 16, 50, 9),
    wordingSize: size(data.wording, 14, 80, 8),
  };
  // Built here, from values that are fixed, validated, or escaped.
  const html: Record<string, string> = {
    fonts,
    brand: /^#[0-9a-f]{6}$/i.test(data.primaryColor) ? data.primaryColor : '#1d4ed8',
    expiry: data.expiresAt ? `<div><dt>Expires</dt><dd>${date(data.expiresAt)}</dd></div>` : '',
    logo: image(data.logo, ''),
    signature: image(data.signature, ''),
    qr: await qrSvg(data.verifyUrl),
  };
  // One pass with a function: inserted text is never scanned for placeholders or `$` patterns.
  return template.replace(/\{\{\{(\w+)\}\}\}|\{\{(\w+)\}\}/g, (_, raw?: string, key?: string) => {
    const value = raw ? html[raw] : escape(text[key ?? ''] ?? missing(key));
    return value ?? missing(raw);
  });
}

function missing(name: string | undefined): never {
  throw new Error(`Unknown placeholder ${name}`);
}
