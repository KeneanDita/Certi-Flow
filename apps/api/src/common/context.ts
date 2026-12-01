import type { Request } from 'express';
import type { Actor, AppDb, PlatformDb, TenantRef, VerifierDb } from '@certiflow/db';
import type { Logger, Storage } from '@certiflow/platform';
import { unauthenticated, type Env } from '@certiflow/shared';
import type { SigningKeys } from '@certiflow/shared/credentials';
import type { Redis } from 'ioredis';

export const API = 'api/v1';

// Injection tokens. Dependencies are always injected by token, so no decorator metadata is needed.
export const ENV = Symbol('ENV');
export const APP_DB = Symbol('APP_DB');
export const PLATFORM_DB = Symbol('PLATFORM_DB');
export const REDIS = Symbol('REDIS');
export const LOGGER = Symbol('LOGGER');
export const VERIFIER_DB = Symbol('VERIFIER_DB');
export const STORAGE = Symbol('STORAGE');
export const SIGNING_KEYS = Symbol('SIGNING_KEYS');

export interface Deps {
  env: Env;
  db: AppDb;
  platform: PlatformDb;
  redis: Redis;
  log: Logger;
  verifier: VerifierDb;
  storage: Storage;
  keys: SigningKeys;
}

export interface RequestContext {
  /** Null on platform and public routes. */
  tenant: TenantRef | null;
  /** '/t/{slug}' when the tenant came from the path, else ''. */
  basePath: string;
  ipHash: string;
  /** Set by the RBAC guard on authenticated routes. */
  actor?: Actor & { sessionFamily: string };
}

export interface AppRequest extends Request {
  ctx: RequestContext;
}

/** The cache-key prefix that keeps tenants apart in Redis. */
export const cachePrefix = (ctx: RequestContext) => `t:${ctx.tenant?.id ?? 'platform'}`;

/** The signed-in member of a tenant. Guards make the failure unreachable; this makes it safe. */
export function memberOf(req: AppRequest) {
  const { actor, tenant, ipHash } = req.ctx;
  if (!actor || !tenant || actor.tenantId !== tenant.id) throw unauthenticated();
  return { actor, tenantId: tenant.id, ipHash };
}
