import type { NextFunction, Request, Response } from 'express';
import { hashIp } from '@certiflow/domain';
import { AppError } from '@certiflow/shared';
import type { AppRequest, Deps } from './context.js';
import { isPublicPath, under } from './public-paths.js';

/** Served without a tenant. /auth without one is super-admin sign-in. */
const PLATFORM = [
  '/health',
  '/api/v1/openapi.json',
  '/api/v1/auth',
  '/api/v1/signup',
  '/api/v1/tenants',
  '/api/v1/ops',
];

/**
 * Attaches the tenant from /t/{slug} or {slug}.BASE_DOMAIN. Fails closed: an unknown slug is 404,
 * an inactive tenant is 403, and a route that needs a tenant is 404 without one.
 */
export function tenantMiddleware({ env, db }: Pick<Deps, 'env' | 'db'>) {
  const resolve = async (req: AppRequest) => {
    const prefixed = /^\/t\/([^/?]+)(?=[/?]|$)/.exec(req.url);
    let slug = prefixed?.[1];
    let basePath = '';
    if (prefixed) {
      basePath = prefixed[0];
      req.url = req.url.slice(basePath.length) || '/';
      if (!req.url.startsWith('/')) req.url = `/${req.url}`;
    } else {
      const host = (req.headers.host ?? '').toLowerCase().replace(/:\d+$/, '');
      if (host.endsWith(`.${env.BASE_DOMAIN}`)) slug = host.slice(0, -env.BASE_DOMAIN.length - 1);
    }
    const path = decodeURIComponent(req.url.split('?')[0] ?? '/').toLowerCase();

    req.ctx = { tenant: null, basePath, ipHash: hashIp(req.ip ?? '', env.IP_HASH_KEY) };
    // Any tenant prefix is ignored here: it must neither block verification nor multiply rate limits.
    if (isPublicPath(path)) return;
    if (slug === undefined) {
      if (under(path, PLATFORM)) return;
      throw new AppError(404, 'not_found', 'Not found.');
    }
    const tenant = /^[a-z0-9-]{1,63}$/.test(slug) ? await db.resolveTenant(slug) : null;
    if (!tenant) throw new AppError(404, 'not_found', 'Not found.');
    if (tenant.status !== 'active') {
      throw new AppError(403, 'tenant_unavailable', 'This workspace is not available.');
    }
    req.ctx.tenant = tenant;
  };
  return (req: Request, _res: Response, next: NextFunction) => {
    resolve(req as AppRequest).then(
      () => next(),
      (error: unknown) =>
        next(error instanceof URIError ? new AppError(400, 'bad_request', 'Bad path.') : error),
    );
  };
}
