import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { hash, verify } from '@node-rs/argon2';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import { jwtVerify, SignJWT } from 'jose';
import {
  sessions,
  users,
  type Actor,
  type AppDb,
  type PlatformDb,
  type PlatformTx,
  type TenantRef,
  type TenantTx,
} from '@certiflow/db';
import { writeAudit } from '@certiflow/domain';
import { AppError, can, unauthenticated, type Env } from '@certiflow/shared';
import {
  APP_DB,
  cachePrefix,
  ENV,
  PLATFORM_DB,
  REDIS,
  type RequestContext,
} from '../../common/context.js';
import { count } from '../../common/rate-limit.guard.js';

export const ACCESS_SECONDS = 15 * 60;
export const REFRESH_SECONDS = 30 * 86_400;
const JWT_OPTIONS = { issuer: 'certiflow', audience: 'certiflow-api' };
// OWASP: Argon2id, 19 MiB, 2 iterations, 1 lane.
// 2 is Algorithm.Argon2id, a const enum that isolated modules cannot import.
const ARGON = { algorithm: 2, memoryCost: 19_456, timeCost: 2, parallelism: 1 };

type UserRow = typeof users.$inferSelect;
export interface SignedIn {
  user: UserRow;
  accessToken: string;
  refreshToken: string;
  csrfToken: string;
  /** The session's absolute end. Rotation never extends it. */
  expiresAt: Date;
}

const invalidCredentials = () =>
  new AppError(401, 'invalid_credentials', 'The email or password is incorrect.');
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
/** True for accounts that may hold a session: active, with a role that grants one. */
const mayUseSession = (user: UserRow) => user.status === 'active' && can(user.role, 'session.use');

@Injectable()
export class AuthService {
  private readonly jwtKey: Uint8Array;
  private dummyHash: Promise<string> | undefined;

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(APP_DB) private readonly db: AppDb,
    @Inject(PLATFORM_DB) private readonly platform: PlatformDb,
    @Inject(REDIS) private readonly redis: Redis,
  ) {
    this.jwtKey = new TextEncoder().encode(env.JWT_SECRET);
  }

  /** Tenant accounts through RLS; super-admins through platform_user, which sees only null tenants. */
  private scope<T>(tenant: TenantRef | null, fn: (tx: TenantTx | PlatformTx) => Promise<T>) {
    return tenant ? this.db.withTenant(tenant.id, fn) : this.platform.transaction(fn);
  }

  private inTenant(
    tenant: TenantRef | null,
    column: typeof users.tenantId | typeof sessions.tenantId,
  ) {
    return tenant ? eq(column, tenant.id) : isNull(column);
  }

  hashPassword(password: string): Promise<string> {
    return hash(password, ARGON);
  }

  /** Bound to the refresh token, so a CSRF token from any other session is useless. */
  private csrfFor(refreshToken: string): string {
    return createHmac('sha256', this.env.CSRF_SECRET).update(refreshToken).digest('base64url');
  }

  private checkCsrf(refreshToken: string, csrfToken: string | undefined) {
    const expected = Buffer.from(this.csrfFor(refreshToken));
    const actual = Buffer.from(csrfToken ?? '');
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
      throw new AppError(403, 'csrf_failed', 'Reload the page and try again.');
    }
  }

  async login(
    ctx: RequestContext,
    input: { email: string; password: string },
    device: string,
  ): Promise<SignedIn> {
    const { tenant, ipHash } = ctx;
    const tenantId = tenant?.id ?? null;
    const email = input.email.toLowerCase();

    // Counted before checking the password, so parallel guesses cannot slip past. Unknown emails
    // are counted too, so lockout does not reveal which accounts exist.
    const lockKey = `${cachePrefix(ctx)}:lockout:${createHmac('sha256', this.env.IP_HASH_KEY).update(email).digest('hex')}`;
    const { n, ttl } = await count(this.redis, lockKey, this.env.LOCKOUT_SECONDS);

    const user = await this.scope(tenant, async (tx) => {
      const [row] = await tx
        .select()
        .from(users)
        .where(and(this.inTenant(tenant, users.tenantId), eq(users.email, email)));
      return row;
    });
    const failed = (action: 'auth.login_failed' | 'auth.locked_out') =>
      this.scope(tenant, (tx) =>
        writeAudit(tx, { tenantId, action, targetType: 'user', targetId: user?.id, ipHash }),
      );

    if (n > this.env.LOCKOUT_THRESHOLD) {
      // Once per lockout, so an attacker cannot flood the log.
      if (n === this.env.LOCKOUT_THRESHOLD + 1) await failed('auth.locked_out');
      throw new AppError(429, 'account_locked', 'Too many failed attempts. Try again later.', [], {
        'retry-after': String(Math.max(ttl, 1)),
      });
    }

    // Always verify something, so timing does not reveal which accounts exist.
    this.dummyHash ??= this.hashPassword(randomBytes(16).toString('hex'));
    const matches = await verify(user?.passwordHash ?? (await this.dummyHash), input.password);
    if (!user || !user.passwordHash || !matches || !mayUseSession(user)) {
      await failed('auth.login_failed');
      throw invalidCredentials();
    }

    await this.redis.del(lockKey);
    const familyId = randomUUID();
    const expiresAt = new Date(Date.now() + REFRESH_SECONDS * 1_000);
    const refreshToken = await this.scope(tenant, async (tx) => {
      await tx.update(users).set({ lastLogin: new Date() }).where(eq(users.id, user.id));
      await writeAudit(tx, {
        tenantId,
        actorId: user.id,
        action: 'auth.login',
        targetType: 'user',
        targetId: user.id,
        ipHash,
      });
      return this.addSession(tx, user, familyId, device, expiresAt);
    });
    return this.signedIn(user, familyId, refreshToken, expiresAt);
  }

  /** Rotates the token. Presenting one that was already used revokes its whole family. */
  async refresh(
    ctx: RequestContext,
    token: string | undefined,
    csrfToken: string | undefined,
    device: string,
  ): Promise<SignedIn> {
    if (!token) throw unauthenticated();
    this.checkCsrf(token, csrfToken);
    const { tenant, ipHash } = ctx;
    const tenantId = tenant?.id ?? null;
    const mine = and(
      this.inTenant(tenant, sessions.tenantId),
      eq(sessions.tokenHash, sha256(token)),
    );

    // Returns null rather than throwing: a rollback would undo the family revocation.
    const result = await this.scope(tenant, async (tx) => {
      const [used] = await tx
        .update(sessions)
        .set({ revokedAt: new Date() })
        .where(and(mine, isNull(sessions.revokedAt), gt(sessions.expiresAt, sql`now()`)))
        .returning();
      if (used) {
        const [user] = await tx.select().from(users).where(eq(users.id, used.userId));
        if (!user || !mayUseSession(user)) {
          await this.revokeFamily(tx, used.familyId);
          return null;
        }
        const next = await this.addSession(tx, user, used.familyId, device, used.expiresAt);
        return { user, used, next };
      }
      const [stale] = await tx.select().from(sessions).where(mine);
      if (!stale?.revokedAt) return null; // unknown or merely expired
      if ((await this.revokeFamily(tx, stale.familyId)) > 0) {
        await writeAudit(tx, {
          tenantId,
          action: 'auth.token_reuse',
          targetType: 'user',
          targetId: stale.userId,
          ipHash,
        });
      }
      return null;
    });
    if (!result) throw unauthenticated();
    return this.signedIn(result.user, result.used.familyId, result.next, result.used.expiresAt);
  }

  async logout(
    ctx: RequestContext,
    token: string | undefined,
    csrfToken: string | undefined,
  ): Promise<void> {
    if (!token) return;
    this.checkCsrf(token, csrfToken);
    const { tenant, ipHash } = ctx;
    await this.scope(tenant, async (tx) => {
      const [session] = await tx
        .select()
        .from(sessions)
        .where(
          and(this.inTenant(tenant, sessions.tenantId), eq(sessions.tokenHash, sha256(token))),
        );
      if (!session || (await this.revokeFamily(tx, session.familyId)) === 0) return;
      await writeAudit(tx, {
        tenantId: tenant?.id ?? null,
        actorId: session.userId,
        action: 'auth.logout',
        targetType: 'user',
        targetId: session.userId,
        ipHash,
      });
    });
  }

  /**
   * The actor for an access token, or null. The session and account are read live, so revocation,
   * deactivation, and role changes apply at once rather than when the token expires.
   */
  async authenticate(
    accessToken: string,
    tenant: TenantRef | null,
  ): Promise<(Actor & { sessionFamily: string }) | null> {
    let claims;
    try {
      claims = (
        await jwtVerify(accessToken, this.jwtKey, { ...JWT_OPTIONS, algorithms: ['HS256'] })
      ).payload;
    } catch {
      return null;
    }
    const { sub, sid, tid } = claims;
    const tenantId = tenant?.id ?? null;
    if (typeof sub !== 'string' || typeof sid !== 'string' || tid !== tenantId) return null;
    const user = await this.scope(tenant, async (tx) => {
      const [row] = await tx
        .select({ user: users })
        .from(sessions)
        .innerJoin(users, eq(users.id, sessions.userId))
        .where(
          and(
            this.inTenant(tenant, sessions.tenantId),
            eq(sessions.familyId, sid),
            eq(sessions.userId, sub),
            isNull(sessions.revokedAt),
            gt(sessions.expiresAt, sql`now()`),
          ),
        )
        .limit(1);
      return row?.user;
    });
    if (!user || !mayUseSession(user)) return null;
    return { userId: user.id, tenantId: user.tenantId, role: user.role, sessionFamily: sid };
  }

  private async addSession(
    tx: TenantTx | PlatformTx,
    user: UserRow,
    familyId: string,
    device: string,
    expiresAt: Date,
  ): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    await tx.insert(sessions).values({
      tenantId: user.tenantId,
      userId: user.id,
      familyId,
      tokenHash: sha256(token),
      device: device.slice(0, 200) || 'unknown',
      expiresAt,
    });
    return token;
  }

  private async revokeFamily(tx: TenantTx | PlatformTx, familyId: string): Promise<number> {
    const revoked = await tx
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(sessions.familyId, familyId), isNull(sessions.revokedAt)))
      .returning({ id: sessions.id });
    return revoked.length;
  }

  private async signedIn(
    user: UserRow,
    familyId: string,
    refreshToken: string,
    expiresAt: Date,
  ): Promise<SignedIn> {
    const accessToken = await new SignJWT({ tid: user.tenantId, sid: familyId })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(user.id)
      .setIssuer(JWT_OPTIONS.issuer)
      .setAudience(JWT_OPTIONS.audience)
      .setIssuedAt()
      .setExpirationTime(`${ACCESS_SECONDS}s`)
      .sign(this.jwtKey);
    return { user, accessToken, refreshToken, csrfToken: this.csrfFor(refreshToken), expiresAt };
  }
}
