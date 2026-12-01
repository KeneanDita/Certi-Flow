import QRCode from 'qrcode';

/** SVG stays sharp at any size. Level Q survives about 25% damage. */
export const qrSvg = (text: string): Promise<string> =>
  QRCode.toString(text, { type: 'svg', errorCorrectionLevel: 'Q', margin: 4 });
