import type { NextFunction, Request, Response } from 'express';
import { PAGE_CSP } from '../modules/verify/verify.view.js';

/** Verification. Needs no tenant, and must keep working for suspended and archived ones (FR-025). */
const PUBLIC = ['/api/v1/public', '/v', '/verify'];
export const under = (path: string, prefixes: string[]) =>
  prefixes.some((p) => path === p || path.startsWith(`${p}/`));
export const isPublicPath = (path: string) => under(path.toLowerCase(), PUBLIC);

/** Set before anything can fail, so errors carry them too. Runs after the tenant prefix is removed. */
export function publicHeaders(req: Request, res: Response, next: NextFunction) {
  if (isPublicPath(req.path)) {
    res.set({
      'cache-control': 'no-store', // R9: a cached "Valid" would survive revocation
      'referrer-policy': 'no-referrer', // the URL contains the signature
      'x-robots-tag': 'noindex',
      'x-content-type-options': 'nosniff',
      'content-security-policy': PAGE_CSP,
    });
  }
  next();
}
