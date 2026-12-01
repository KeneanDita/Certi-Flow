import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import pixelmatch from 'pixelmatch';
import { PDFDocument } from 'pdf-lib';
import { PNG } from 'pngjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  buildCertificate,
  createRenderer,
  type CertificateData,
  type Renderer,
} from '../src/index.js';
import { decodeQr, extractText, fontNames, rasterize } from '../src/testing.js';

let renderer: Renderer;
beforeAll(async () => {
  renderer = await createRenderer();
});
afterAll(() => renderer?.close());

const url = `https://certiflow.example/v/CF-2026-8H3K-92QX-0000-ZZZZ?sig=${'aB3-_'.repeat(8)}xyz`;
const data: CertificateData = {
  publicId: 'CF-2026-8H3K-92QX-0000-ZZZZ',
  holderName: 'Amina Said',
  programTitle: 'Annual Safety Training',
  issuer: 'Acme Clinics',
  issuedAt: new Date('2026-12-01T10:00:00Z'),
  expiresAt: new Date('2027-12-01T10:00:00Z'),
  verifyUrl: url,
  primaryColor: '#1d4ed8',
  signerName: 'David Mensah',
  wording: 'has successfully completed',
};
const render = (over: Partial<CertificateData> = {}) => renderer.certificate({ ...data, ...over });

describe('certificate', () => {
  it('carries a QR code that decodes to exactly the verification link', async () => {
    expect(await decodeQr(await render())).toBe(url);
  });

  it('is one A4 landscape page with metadata', async () => {
    const pdf = await PDFDocument.load(await render(), { updateMetadata: false });
    expect(pdf.getPageCount()).toBe(1);
    const { width, height } = pdf.getPage(0).getSize();
    expect(Math.abs(width - 841.89)).toBeLessThan(1);
    expect(Math.abs(height - 595.28)).toBeLessThan(1);
    expect(pdf.getTitle()).toBe('Annual Safety Training');
    expect(pdf.getAuthor()).toBe('Acme Clinics');
    expect(pdf.getSubject()).toBe(data.publicId);
  });

  it('matches its visual snapshot', async () => {
    const path = new URL('./certificate-v1.png', import.meta.url);
    const actual = PNG.sync.read(await rasterize(await render()));
    if (!existsSync(path) && !process.env.CI) writeFileSync(path, PNG.sync.write(actual));
    const expected = PNG.sync.read(readFileSync(path));
    const { width, height } = expected;
    expect([actual.width, actual.height]).toEqual([width, height]);
    const changed = pixelmatch(actual.data, expected.data, undefined, width, height, {
      threshold: 0.2,
    });
    expect(changed / (width * height)).toBeLessThan(0.005);
  });

  it('stays on one page, untruncated, with a decodable code when every field is long', async () => {
    const long = await render({
      holderName: 'Maximiliana Wolfeschlegelsteinhausen-Featherstonehaugh '.repeat(2) + 'LASTNAME',
      programTitle: 'Advanced Occupational Health, Safety and Risk '.repeat(3) + 'LASTWORD',
      wording: 'has demonstrated to the satisfaction of the board '.repeat(5),
      issuer: 'International Association of Clinical Training Providers '.repeat(2),
    });
    expect((await PDFDocument.load(long)).getPageCount()).toBe(1);
    expect(await decodeQr(long)).toBe(url);
    const text = await extractText(long);
    for (const part of ['LASTNAME', 'LASTWORD', data.publicId]) expect(text).toContain(part);
  });

  it('embeds fonts and draws names with diacritics and Cyrillic', async () => {
    const text = await extractText(await render({ holderName: 'Zoë Żółć Ивана' }));
    expect(text).toContain('Zoë Żółć Ивана');
    // Anything else came from this machine, and would look different on another.
    const fonts = await fontNames(await render());
    expect(fonts.some((f) => /SourceSerif/.test(f))).toBe(true);
    expect(fonts.filter((f) => !/SourceSerif|Inter/.test(f))).toEqual([]);
  });

  it('shows every field, and omits expiry when there is none', async () => {
    const html = await buildCertificate(data);
    for (const text of [
      'Amina Said',
      'Annual Safety Training',
      'Acme Clinics',
      data.publicId,
      '1 December 2026',
      '1 December 2027',
      'David Mensah',
      'certiflow.example',
    ]) {
      expect(html).toContain(text);
    }
    expect(await buildCertificate({ ...data, expiresAt: null })).not.toContain('Expires');
  });
});

describe('hostile content', () => {
  it('is escaped in every field, and is never expanded as a template', async () => {
    const evil = `<img src=x onerror=alert(1)>"'&{{publicId}}$&`;
    const fields = { holderName: evil, programTitle: evil, issuer: evil, signerName: evil };
    const html = await buildCertificate({ ...data, ...fields, wording: evil });
    expect(html).not.toContain('<img src=x');
    expect(html.match(/&lt;img src=x/g)?.length).toBeGreaterThanOrEqual(5);
    expect(html).toContain('{{publicId}}$&amp;');
  });

  it.each(['red;}body{display:none', 'url(http://x)', '#fff', ''])(
    'replaces color %j with the default',
    async (primaryColor) => {
      expect(await buildCertificate({ ...data, primaryColor })).toContain('--brand: #1d4ed8;');
    },
  );

  it.each(['https://x.test/a.png', 'data:text/html;base64,AAAA', 'data:image/svg+xml;base64,AA'])(
    'refuses image %s',
    async (logo) => {
      await expect(buildCertificate({ ...data, logo })).rejects.toThrow(/image/);
    },
  );

  it('cannot reach the network or run scripts', async () => {
    let hits = 0;
    const server = createServer((_, res) => {
      hits += 1;
      res.end();
    }).listen(0);
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    await renderer.html(`<img src="${origin}/a.png"><link rel="stylesheet" href="${origin}/b.css">
      <iframe src="${origin}/c"></iframe><script>fetch('${origin}/d')</script>
      <meta http-equiv="refresh" content="0;url=${origin}/f">
      <style>body{background:url(${origin}/e)}</style>`);
    server.close();
    expect(hits).toBe(0);
  });

  it('cannot read local files', async () => {
    const pdf = await renderer.html('<p>safe</p><iframe src="file:///etc/passwd"></iframe>');
    expect((await extractText(pdf)).trim()).not.toContain('root');
  });
});

it('reuses one browser, and replaces it if it dies', async () => {
  await render();
  const first = renderer.browserId();
  await Promise.all([render(), render()]);
  expect(renderer.browserId()).toBe(first);
  await renderer.killBrowser();
  expect(await decodeQr(await render())).toBe(url);
  expect(renderer.browserId()).not.toBe(first);
});
