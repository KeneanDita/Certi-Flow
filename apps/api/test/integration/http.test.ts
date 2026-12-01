import { jwtVerify, SignJWT, type JWTPayload } from 'jose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TENANT_A, TENANT_B, USERS } from '@certiflow/db/seed/fixtures';
import { startHarness, type Harness } from '../setup.js';

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
beforeEach(() => h.reset());
afterAll(() => h?.stop());

const A = `/t/${TENANT_A.slug}/api/v1`;
const B = `/t/${TENANT_B.slug}/api/v1`;

describe('RBAC guard', () => {
  it('denies a route without an access declaration, to everyone', async () => {
    for (const user of [USERS.adminA, USERS.learnerA]) {
      const res = await h.get(`${A}/probe/undeclared`, await h.bearer(user));
      expect(res.status).toBe(403);
    }
    expect((await h.get(`${A}/probe/undeclared`)).status).toBe(403);
  });

  it('denies a learner an admin action', async () => {
    expect((await h.get(`${A}/probe/admin`, await h.bearer(USERS.adminA))).status).toBe(200);
    const res = await h.get(`${A}/probe/admin`, await h.bearer(USERS.learnerA));
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('forbidden');
  });

  it.each(['', 'Bearer', 'Bearer x.y.z', 'Basic abc', 'Bearer eyJhbGciOiJub25lIn0.e30.'])(
    'rejects authorization %j',
    async (authorization) => {
      expect((await h.get(`${A}/auth/probe`, { authorization })).status).toBe(401);
    },
  );

  it('rejects a validly signed token whose tenant, issuer, or session does not match', async () => {
    const { accessToken } = await h.login(USERS.learnerA);
    const { payload } = await jwtVerify(accessToken, new TextEncoder().encode(h.env.JWT_SECRET));
    const call = async (claims: JWTPayload, secret = h.env.JWT_SECRET) => {
      const token = await new SignJWT({ ...payload, ...claims })
        .setProtectedHeader({ alg: 'HS256' })
        .sign(new TextEncoder().encode(secret));
      return (await h.get(`${A}/auth/probe`, { authorization: `Bearer ${token}` })).status;
    };
    expect(await call({})).toBe(200);
    expect(await call({ tid: TENANT_B.id })).toBe(401);
    expect(await call({ tid: null })).toBe(401);
    expect(await call({ iss: 'other' })).toBe(401);
    expect(await call({ aud: 'other' })).toBe(401);
    expect(await call({ exp: 1 })).toBe(401);
    expect(await call({ sub: USERS.adminA.id })).toBe(401);
    expect(await call({}, 'wrong-secret-'.repeat(4))).toBe(401);
  });

  it('applies role changes and deactivation to tokens already issued', async () => {
    const auth = await h.bearer(USERS.adminA);
    const set = (column: string, value: string) =>
      h.pg.ownerQuery(`update users set ${column} = $1 where id = $2`, [value, USERS.adminA.id]);
    await set('role', 'learner');
    expect((await h.get(`${A}/probe/admin`, auth)).status).toBe(403);
    await set('status', 'deactivated');
    expect((await h.get(`${A}/auth/probe`, auth)).status).toBe(401);
  });
});

describe('query-layer scope', () => {
  const get = async (id: string, as: typeof USERS.learnerA) =>
    h.get(`${A}/probe/users/${id}`, await h.bearer(as));

  it('lets learners reach only their own records', async () => {
    expect((await get(USERS.learnerA.id, USERS.learnerA)).status).toBe(200);
    expect((await get(USERS.otherLearnerA.id, USERS.learnerA)).status).toBe(404);
  });

  it('lets admins reach their tenant, and answers foreign and missing IDs identically', async () => {
    expect((await get(USERS.learnerA.id, USERS.adminA)).status).toBe(200);
    const foreign = await get(USERS.learnerB.id, USERS.adminA);
    const missing = await get('00000000-0000-4000-8000-000000000000', USERS.adminA);
    expect(foreign.status).toBe(404);
    expect(foreign.body).toEqual(missing.body);
  });
});

describe('requests', () => {
  it('drops undeclared input', async () => {
    const auth = await h.bearer(USERS.learnerA);
    const res = await h.post(`${A}/probe/echo?x=1`, { n: 1, isAdmin: true }, auth);
    expect(res.body).toEqual({ body: { n: 1 }, query: {} });
  });

  it('reports invalid input without echoing it', async () => {
    const auth = await h.bearer(USERS.learnerA);
    const res = await h.post(`${A}/probe/echo`, { n: 'hunter2' }, auth);
    expect(res.status).toBe(400);
    expect(res.body.details).toEqual([{ path: 'body.n', message: expect.any(String) }]);
    expect(JSON.stringify(res.body)).not.toContain('hunter2');
  });

  it('hides unexpected errors', async () => {
    const res = await h.get(`${A}/probe/crash`, await h.bearer(USERS.learnerA));
    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      code: 'internal_error',
      message: 'Something went wrong.',
      details: [],
    });
  });

  it.each([
    ['unknown route', 'GET', `${A}/nope`, 404],
    ['no tenant', 'GET', '/api/v1/probe/admin', 404],
    ['bad escape', 'GET', '/t/acme/%E0%A4%A', 400],
    ['odd slug', 'GET', '/t/..%2f/api/v1/auth/probe', 404],
  ])('answers %s in the standard shape', async (_, method, path, status) => {
    const res = await h.send(method, path);
    expect(res.status).toBe(status);
    expect(Object.keys(res.body).sort()).toEqual(['code', 'details', 'message']);
  });

  it('rejects oversized and malformed JSON', async () => {
    const big = await h.post(`${A}/auth/login`, { email: 'x'.repeat(2_000_000) });
    expect(big.status).toBe(413);
    const bad = await h.post(`${A}/auth/login`, '{"email":');
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe('bad_request');
  });

  it('serves health and OpenAPI without a tenant', async () => {
    expect((await h.get('/health')).body).toEqual({ status: 'ok' });
    const doc = await h.get('/api/v1/openapi.json');
    expect(doc.body.openapi).toBe('3.1.0');
    expect(doc.body.paths['/api/v1/auth/login'].post.requestBody).toBeDefined();
    expect(doc.body.paths['/api/v1/probe/users/{id}'].get.parameters).toHaveLength(1);
  });
});

describe('rate limits', () => {
  it('are per user and per tenant, with Retry-After', async () => {
    h.setRateLimit('ai', 2);
    const learner = await h.bearer(USERS.learnerA);
    const other = await h.bearer(USERS.otherLearnerA);
    const statuses = [];
    for (let i = 0; i < 3; i++) statuses.push((await h.post(`${A}/probe/ai`, {}, learner)).status);
    expect(statuses).toEqual([201, 201, 429]);
    const limited = await h.post(`${A}/probe/ai`, {}, learner);
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    expect((await h.post(`${A}/probe/ai`, {}, other)).status).toBe(201);
    const b = await h.post(`${B}/probe/ai`, {}, await h.bearer(USERS.learnerB));
    expect(b.status).toBe(201);
    const keys = await h.redis.keys('*');
    expect(keys.every((k) => /^t:(platform|[0-9a-f-]{36}):/.test(k))).toBe(true);
    expect(keys.join()).not.toMatch(/127\.0\.0\.1|acme\.test/);
  });
});
