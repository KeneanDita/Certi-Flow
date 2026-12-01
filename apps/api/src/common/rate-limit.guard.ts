import {
  Inject,
  Injectable,
  SetMetadata,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import type { Redis } from 'ioredis';
import { AppError, type Env } from '@certiflow/shared';
import { cachePrefix, ENV, REDIS, type AppRequest } from './context.js';

export type Bucket = 'auth' | 'verification' | 'lookup' | 'upload' | 'ai';
const BUCKET = 'certiflow:rate-limit';
const WINDOW_SECONDS = 60;

/** Limits a route per minute (FR-034), per user when signed in and otherwise per hashed address. */
export const RateLimit = (bucket: Bucket) => SetMetadata(BUCKET, bucket);

const limitOf = (env: Env, bucket: Bucket): number =>
  ({
    auth: env.RATE_LIMIT_AUTH,
    verification: env.RATE_LIMIT_VERIFICATION,
    lookup: env.RATE_LIMIT_LOOKUP,
    upload: env.RATE_LIMIT_UPLOAD,
    ai: env.RATE_LIMIT_AI,
  })[bucket];

/** Counts and sets the expiry atomically, so no counter can be left without one. */
export const COUNT_SCRIPT = `
local n = redis.call('INCR', KEYS[1])
if n == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return {n, redis.call('TTL', KEYS[1])}`;

export async function count(redis: Redis, key: string, ttlSeconds: number) {
  const [n, ttl] = (await redis.eval(COUNT_SCRIPT, 1, key, ttlSeconds)) as [number, number];
  return { n, ttl };
}

/** Runs after RbacGuard, so signed-in callers are known. If Redis is down the request fails. */
@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const bucket = Reflect.getMetadata(BUCKET, context.getHandler()) as Bucket | undefined;
    if (!bucket) return true;
    const { ctx } = context.switchToHttp().getRequest<AppRequest>();
    const subject = ctx.actor?.userId ?? ctx.ipHash;
    const key = `${cachePrefix(ctx)}:rl:${bucket}:${context.getHandler().name}:${subject}`;
    const { n, ttl } = await count(this.redis, key, WINDOW_SECONDS);
    if (n <= limitOf(this.env, bucket)) return true;
    throw new AppError(429, 'rate_limited', 'Too many requests. Try again shortly.', [], {
      'retry-after': String(Math.max(ttl, 1)),
    });
  }
}
