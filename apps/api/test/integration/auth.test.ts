import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SEED_PASSWORD, TENANT_A, TENANT_B, USERS } from '@certiflow/db/seed/fixtures';
import { startHarness, type Harness } from '../setup.js';

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
beforeEach(() => h.reset());
afterAll(() => h?.stop());

const A = `/t/${TENANT_A.slug}/api/v1`;
const B = `/t/${TENANT_B.slug}/api/v1`;
const ok = { email: USERS.learnerA.email, password: SEED_PASSWORD };

describe('login', () => {
  it('signs in a seeded user and sets a hardened refresh cookie', async () => {
    const res = await h.post(`${A}/auth/login`, ok);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      accessToken: expect.any(String),
      expiresIn: 900,
      user: { id: USERS.learnerA.id, role: 'learner' },
    });
    expect(JSON.stringify(res.body)).not.toContain('argon2');
    const cookie = res.setCookie('cf_refresh');
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
    expect(cookie).toContain(`Path=${A}/auth`);
    expect(JSON.stringify(res.body)).not.toContain(res.cookie('cf_refresh'));
  });

  it('matches email case-insensitively', async () => {
    const res = await h.post(`${A}/auth/login`, { ...ok, email: ok.email.toUpperCase() });
    expect(res.status).toBe(200);
  });

  it('gives identical answers for a wrong password, unknown user, and other tenant’s user', async () => {
    const answers = await Promise.all([
      h.post(`${A}/auth/login`, { ...ok, password: 'wrong' }),
      h.post(`${A}/auth/login`, { ...ok, email: 'nobody@example.test' }),
      h.post(`${A}/auth/login`, { ...ok, email: USERS.learnerB.email }),
      h.post(`${A}/auth/login`, { ...ok, email: USERS.superAdmin.email }),
    ]);
    for (const a of answers) {
      expect(a.status).toBe(401);
      expect(a.body).toEqual(answers[0].body);
    }
  });

  it('keeps the same email in two tenants separate', async () => {
    const a = await h.post(`${A}/auth/login`, {
      email: USERS.adminA.email,
      password: SEED_PASSWORD,
    });
    const b = await h.post(`${B}/auth/login`, {
      email: USERS.adminB.email,
      password: SEED_PASSWORD,
    });
    expect(USERS.adminA.email).toBe(USERS.adminB.email);
    expect(a.body.user.id).toBe(USERS.adminA.id);
    expect(b.body.user.id).toBe(USERS.adminB.id);
  });

  it('refuses deactivated users, and instructors, who hold no v1 permission', async () => {
    for (const user of [USERS.deactivatedA, USERS.instructorA]) {
      const res = await h.post(`${A}/auth/login`, { email: user.email, password: SEED_PASSWORD });
      expect(res.status).toBe(401);
    }
  });

  it('signs a super-admin in without a tenant', async () => {
    const res = await h.post('/api/v1/auth/login', {
      email: USERS.superAdmin.email,
      password: SEED_PASSWORD,
    });
    expect(res.status).toBe(200);
    expect(res.body.user.role).toBe('super_admin');
  });

  it('rejects malformed input with the standard error shape', async () => {
    const res = await h.post(`${A}/auth/login`, { email: 'x' });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      code: 'validation_failed',
      message: expect.any(String),
      details: expect.any(Array),
    });
  });

  it('resolves the tenant from the subdomain', async () => {
    const res = await h.post('/api/v1/auth/login', ok, { host: `${TENANT_A.slug}.certiflow.test` });
    expect(res.status).toBe(200);
  });

  it('answers 404 for unknown tenants and 403 for suspended ones', async () => {
    expect((await h.post('/t/nope/api/v1/auth/login', ok)).status).toBe(404);
    await h.pg.ownerQuery(`update tenants set status = 'suspended' where id = $1`, [TENANT_A.id]);
    const res = await h.post(`${A}/auth/login`, ok);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('tenant_unavailable');
  });
});

describe('lockout and rate limiting', () => {
  it('locks an account after repeated failures, even for the right password', async () => {
    for (let i = 0; i < 5; i++) await h.post(`${A}/auth/login`, { ...ok, password: 'wrong' });
    const res = await h.post(`${A}/auth/login`, ok);
    expect(res.status).toBe(429);
    expect(res.body.code).toBe('account_locked');
  });

  it('cannot be beaten by parallel guesses', async () => {
    const guesses = await Promise.all(
      Array.from({ length: 15 }, () => h.post(`${A}/auth/login`, { ...ok, password: 'wrong' })),
    );
    expect(guesses.filter((g) => g.status === 401)).toHaveLength(5);
  });

  it('locks unknown emails too, so lockout reveals nothing', async () => {
    const ghost = { email: 'ghost@example.test', password: 'wrong' };
    for (let i = 0; i < 5; i++) await h.post(`${A}/auth/login`, ghost);
    expect((await h.post(`${A}/auth/login`, ghost)).body.code).toBe('account_locked');
  });

  it('does not lock the same email in another tenant', async () => {
    const admin = { email: USERS.adminA.email, password: 'wrong' };
    for (let i = 0; i < 6; i++) await h.post(`${A}/auth/login`, admin);
    const res = await h.post(`${B}/auth/login`, { ...admin, password: SEED_PASSWORD });
    expect(res.status).toBe(200);
  });

  it('clears the failure count on success', async () => {
    for (let i = 0; i < 4; i++) await h.post(`${A}/auth/login`, { ...ok, password: 'wrong' });
    expect((await h.post(`${A}/auth/login`, ok)).status).toBe(200);
    expect((await h.post(`${A}/auth/login`, { ...ok, password: 'wrong' })).status).toBe(401);
  });

  it('rate-limits sign-in by address', async () => {
    await h.setRateLimit('auth', 3);
    const statuses = [];
    for (let i = 0; i < 4; i++) {
      statuses.push((await h.post(`${A}/auth/login`, { ...ok, email: `u${i}@x.test` })).status);
    }
    expect(statuses).toEqual([401, 401, 401, 429]);
  });
});

describe('refresh rotation', () => {
  it('rotates the token and returns a working access token', async () => {
    const s = await h.login(USERS.learnerA);
    const r = await s.refresh();
    expect(r.status).toBe(200);
    expect(r.cookie('cf_refresh')).not.toBe(s.refreshToken);
    const probe = await h.get(`${A}/auth/probe`, { authorization: `Bearer ${r.body.accessToken}` });
    expect(probe.status).not.toBe(401);
  });

  it('revokes the whole family when a rotated token is reused', async () => {
    const s = await h.login(USERS.learnerA);
    const second = await s.refresh();
    expect((await s.refresh()).status).toBe(401); // the stolen, already-used token
    const third = await s.refreshWith(second.cookie('cf_refresh'), second.body.csrfToken);
    expect(third.status).toBe(401); // the legitimate successor is dead as well
    const live = await h.pg.ownerQuery('select 1 from sessions where revoked_at is null');
    expect(live).toEqual([]);
  });

  it('lets exactly one of several concurrent refreshes win', async () => {
    const s = await h.login(USERS.learnerA);
    const results = await Promise.all([s.refresh(), s.refresh(), s.refresh()]);
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
  });

  it('leaves other sessions of the same user alone', async () => {
    const stolen = await h.login(USERS.learnerA);
    const other = await h.login(USERS.learnerA);
    await stolen.refresh();
    await stolen.refresh();
    expect((await other.refresh()).status).toBe(200);
  });

  it('does not extend the session’s absolute lifetime', async () => {
    const s = await h.login(USERS.learnerA);
    await s.refresh();
    const rows = await h.pg.ownerQuery<{ n: number }>(
      'select count(distinct expires_at)::int as n from sessions',
    );
    expect(rows).toEqual([{ n: 1 }]);
  });

  it('refuses expired sessions and deactivated users', async () => {
    const expired = await h.login(USERS.learnerA);
    await h.pg.ownerQuery(`update sessions set expires_at = now() - interval '1 second'`);
    expect((await expired.refresh()).status).toBe(401);
    const gone = await h.login(USERS.learnerA);
    await h.pg.ownerQuery(`update users set status = 'deactivated' where id = $1`, [
      USERS.learnerA.id,
    ]);
    expect((await gone.refresh()).status).toBe(401);
  });

  it('refuses a token presented to another tenant', async () => {
    const s = await h.login(USERS.learnerA);
    const res = await h.post(`${B}/auth/refresh`, undefined, {
      cookie: `cf_refresh=${s.refreshToken}`,
      'x-csrf-token': s.csrfToken,
    });
    expect(res.status).toBe(401);
  });

  it('works for super-admins', async () => {
    const s = await h.login(USERS.superAdmin);
    expect((await s.refresh()).status).toBe(200);
  });
});

describe('CSRF', () => {
  it.each(['refresh', 'logout'])('rejects %s without the CSRF header', async (action) => {
    const s = await h.login(USERS.learnerA);
    const res = await h.post(`${A}/auth/${action}`, undefined, {
      cookie: `cf_refresh=${s.refreshToken}; cf_csrf=${s.csrfToken}`,
    });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('csrf_failed');
    expect((await s.refresh()).status).toBe(200); // the session was not consumed
  });

  it('rejects a CSRF token from another session', async () => {
    const mine = await h.login(USERS.learnerA);
    const other = await h.login(USERS.learnerA);
    const res = await mine.refreshWith(mine.refreshToken, other.csrfToken);
    expect(res.status).toBe(403);
  });
});

describe('logout', () => {
  it('revokes the session, including its access token', async () => {
    const s = await h.login(USERS.learnerA);
    const bearer = { authorization: `Bearer ${s.accessToken}` };
    expect((await h.get(`${A}/auth/probe`, bearer)).status).not.toBe(401);
    expect((await s.logout()).status).toBe(204);
    expect((await h.get(`${A}/auth/probe`, bearer)).status).toBe(401);
    expect((await s.refresh()).status).toBe(401);
  });

  it('stores no usable token at rest', async () => {
    const s = await h.login(USERS.learnerA);
    const rows = await h.pg.ownerQuery<{ token_hash: string }>('select token_hash from sessions');
    expect(rows.map((r) => r.token_hash)).not.toContain(s.refreshToken);
  });
});
