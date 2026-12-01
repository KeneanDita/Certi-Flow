import { createCanvas } from '@napi-rs/canvas';
import jsqr from 'jsqr';
import { PDFDict, PDFDocument, PDFName } from 'pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

/** Reading PDFs back, for tests only. */
const SCALE = 2;
const open = (pdf: Uint8Array) =>
  getDocument({ data: new Uint8Array(pdf), verbosity: 0, useSystemFonts: false }).promise;

async function draw(pdf: Uint8Array) {
  const page = await (await open(pdf)).getPage(1);
  const viewport = page.getViewport({ scale: SCALE });
  const canvas = createCanvas(Math.round(viewport.width), Math.round(viewport.height));
  const context = canvas.getContext('2d');
  await page.render({ canvas: canvas as never, canvasContext: context as never, viewport }).promise;
  return { canvas, context };
}

export async function rasterize(pdf: Uint8Array): Promise<Buffer> {
  return (await draw(pdf)).canvas.toBuffer('image/png');
}

export async function decodeQr(pdf: Uint8Array): Promise<string | null> {
  const { canvas, context } = await draw(pdf);
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  // CommonJS: the function may be nested under `default`.
  const decode = ((jsqr as unknown as { default?: unknown }).default ?? jsqr) as (
    data: Uint8ClampedArray,
    width: number,
    height: number,
  ) => { data: string } | null;
  return decode(new Uint8ClampedArray(data), canvas.width, canvas.height)?.data ?? null;
}

export async function extractText(pdf: Uint8Array): Promise<string> {
  const doc = await open(pdf);
  let text = '';
  for (let n = 1; n <= doc.numPages; n++) {
    const { items } = await (await doc.getPage(n)).getTextContent();
    text += items.map((i) => ('str' in i ? i.str + (i.hasEOL ? ' ' : '') : '')).join('');
  }
  return text.replace(/\s+/g, ' ');
}

/** Base names of every font the PDF uses. */
export async function fontNames(pdf: Uint8Array): Promise<string[]> {
  const doc = await PDFDocument.load(pdf);
  const names = doc.context.enumerateIndirectObjects().flatMap(([, object]) => {
    const name = object instanceof PDFDict ? object.lookup(PDFName.of('BaseFont')) : undefined;
    return name instanceof PDFName ? [name.decodeText().replace(/^[A-Z]{6}\+/, '')] : [];
  });
  return [...new Set(names)];
}
