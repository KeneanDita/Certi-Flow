import { PDFDocument } from 'pdf-lib';
import { chromium, type Browser } from 'playwright';
import { buildCertificate, type CertificateData } from './certificate.js';

/** One Chromium, reused across renders and replaced if it dies. Each render has its own context. */
export async function createRenderer() {
  let browser: Promise<Browser> | undefined;
  let launches = 0;
  const get = async (): Promise<Browser> => {
    const pending = browser;
    const current = await pending?.catch(() => undefined);
    if (current?.isConnected()) return current;
    // Only the first caller to notice replaces it; the others share the replacement.
    if (browser === pending) {
      launches += 1;
      browser = chromium.launch();
    }
    return browser as Promise<Browser>;
  };

  const print = async (html: string): Promise<Uint8Array> => {
    const context = await (
      await get()
    ).newContext({ javaScriptEnabled: false, offline: true, serviceWorkers: 'block' });
    try {
      // Templates are self-contained. Anything else, including file:, is refused.
      await context.route('**/*', (route) => route.abort());
      const page = await context.newPage();
      await page.setContent(html, { waitUntil: 'load', timeout: 20_000 });
      return await page.pdf({ preferCSSPageSize: true, printBackground: true });
    } finally {
      await context.close().catch(() => {});
    }
  };
  const render = async (html: string): Promise<Uint8Array> => {
    try {
      return await print(html);
    } catch (error) {
      if ((await browser?.catch(() => undefined))?.isConnected()) throw error;
      return print(html); // the browser died underneath us
    }
  };

  await get();
  return {
    async certificate(data: CertificateData): Promise<Uint8Array> {
      const pdf = await PDFDocument.load(await render(await buildCertificate(data)));
      pdf.setTitle(data.programTitle);
      pdf.setAuthor(data.issuer);
      pdf.setSubject(data.publicId);
      pdf.setKeywords([data.publicId]);
      pdf.setProducer('CertiFlow');
      pdf.setCreator('CertiFlow');
      return pdf.save();
    },
    html: render,
    browserId: () => launches,
    killBrowser: async () => (await browser)?.close(),
    close: async () => (await browser?.catch(() => undefined))?.close(),
  };
}
export type Renderer = Awaited<ReturnType<typeof createRenderer>>;
