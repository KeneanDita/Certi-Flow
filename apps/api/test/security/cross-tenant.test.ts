import { DiscoveryService } from '@nestjs/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ATTEMPTS, SEED_PASSWORD, TENANT_A, TENANT_B, USERS } from '@certiflow/db/seed/fixtures';
import { issueForAttempt } from '@certiflow/domain';
import { signCredential } from '@certiflow/shared/credentials';
import { buildOpenApi, listRoutes, type RouteInfo } from '../../src/common/http.module.js';
import { startHarness, type Harness } from '../setup.js';

/**
 * Constitution I: every endpoint is attacked across tenants and must fail closed. A new route
 * without a fixture fails this suite. For a route that takes IDs, the fixture must supply another
 * tenant's IDs, which have to be indistinguishable from missing ones.
 */
const MISSING = '00000000-0000-4000-8000-000000000000';
interface Fixture {
  /** Replaces :params. `foreign` values belong to tenant B; `missing` belong to nobody. */
  params?: { foreign: Record<string, string>; missing: Record<string, string> };
  /** Creates tenant B's record and returns the IDs to use as `params.foreign`. */
  before?: (h: Harness) => Promise<Record<string, string>>;
  /** Read before and after every attack. It must not change. */
  untouched?: (h: Harness) => Promise<unknown>;
  body?: unknown;
  /** Who in tenant A holds the permission, so that denial is due to isolation and not RBAC. */
  as?: (typeof USERS)[keyof typeof USERS];
  /** For routes without @Requires: the attack, which must throw or fail an expectation on leak. */
  attack?: (h: Harness) => Promise<void>;
}

const bothWays = async (h: Harness, action: 'refresh' | 'logout') => {
  const victim = await h.login(USERS.adminB);
  const res = await h.post(`/t/${TENANT_A.slug}/api/v1/auth/${action}`, undefined, {
    cookie: `cf_refresh=${victim.refreshToken}`,
    'x-csrf-token': victim.csrfToken,
  });
  expect(res.cookie('cf_refresh')).toBe('');
  // The other tenant's session must be neither usable nor revocable from here.
  expect((await victim.refresh()).status).toBe(200);
};

const issueIn = async (h: Harness, attempt: (typeof ATTEMPTS)['autoA']) => {
  const { tenantId, id } = attempt;
  await h.db.withTenant(tenantId, (tx) =>
    issueForAttempt(tx, { tenantId, attemptId: id, trigger: 'auto' }),
  );
  const [row] = await h.pg.ownerQuery<{ id: string; public_id: string }>(
    'select id, public_id from credentials where attempt_id = $1',
    [id],
  );
  return row;
};
const twoTenants = async (h: Harness) => {
  const a = (await issueIn(h, ATTEMPTS.autoA)).public_id;
  const b = (await issueIn(h, ATTEMPTS.autoB)).public_id;
  return { a, b, sigB: signCredential(b, 1, h.keys) };
};
const foreignSignature = async (h: Harness, path: string) => {
  const { a, b, sigB } = await twoTenants(h);
  expect((await h.get(`/${path}/${b}?sig=${sigB}`)).status).toBe(200);
  for (const prefix of ['', '/t/acme', '/t/globex']) {
    const res = await h.get(`${prefix}/${path}/${a}?sig=${sigB}`);
    expect(res.status).toBe(404);
    expect(JSON.stringify(res.body)).not.toContain(ATTEMPTS.autoA.programTitle);
  }
};
const publicFieldsOnly = async (h: Harness, path: string) => {
  const { a } = await twoTenants(h);
  const text = JSON.stringify((await h.get(`/${path}${a}`)).body);
  for (const secret of [USERS.learnerA.email, USERS.learnerA.id, TENANT_A.id, ATTEMPTS.autoA.id]) {
    expect(text).not.toContain(secret);
  }
};
const credentialOfB: Partial<Fixture> = {
  params: { foreign: { id: 'CREDENTIAL' }, missing: { id: MISSING } },
  before: async (h) => ({ id: (await issueIn(h, ATTEMPTS.autoB)).id }),
  untouched: (h) => h.pg.ownerQuery('select * from credentials order by id'),
};

const fixtures: Record<string, Fixture> = {
  'GET /health': {
    attack: async (h) => expect((await h.get('/health')).body).toEqual({ status: 'ok' }),
  },
  'GET /api/v1/openapi.json': {
    attack: async (h) => {
      const text = JSON.stringify((await h.get('/api/v1/openapi.json')).body);
      for (const t of [TENANT_A, TENANT_B]) expect(text).not.toContain(t.id);
    },
  },
  'POST /api/v1/auth/login': {
    attack: async (h) => {
      for (const [slug, victim] of [
        [TENANT_A.slug, USERS.learnerB],
        [TENANT_B.slug, USERS.learnerA],
        [TENANT_A.slug, USERS.superAdmin],
      ] as const) {
        const res = await h.post(`/t/${slug}/api/v1/auth/login`, {
          email: victim.email,
          password: SEED_PASSWORD,
        });
        expect(res.status).toBe(401);
      }
      const res = await h.post('/api/v1/auth/login', {
        email: USERS.adminA.email,
        password: SEED_PASSWORD,
      });
      expect(res.status).toBe(401);
    },
  },
  'POST /api/v1/auth/refresh': { attack: (h) => bothWays(h, 'refresh') },
  'POST /api/v1/auth/logout': { attack: (h) => bothWays(h, 'logout') },

  'GET /api/v1/credentials': {
    attack: async (h) => {
      await issueIn(h, ATTEMPTS.autoB);
      const res = await h.get('/t/acme/api/v1/credentials', await h.bearer(USERS.adminA));
      expect(res.body.items).toEqual([]);
    },
  },
  'GET /api/v1/attempts': {
    attack: async (h) => {
      await h.pg.ownerQuery(`update attempts set issuance_state = 'awaiting_admin'`);
      const res = await h.get('/t/acme/api/v1/attempts', await h.bearer(USERS.adminA));
      expect(JSON.stringify(res.body)).not.toContain(ATTEMPTS.autoB.id);
    },
    as: USERS.adminA,
  },
  'GET /api/v1/credentials/:id/download': { as: USERS.adminA, ...credentialOfB },
  'POST /api/v1/credentials/:id/revoke': {
    as: USERS.adminA,
    body: { reason: 'attack' },
    ...credentialOfB,
  },
  'POST /api/v1/credentials/:id/reissue': { as: USERS.adminA, body: {}, ...credentialOfB },
  'POST /api/v1/attempts/:id/issue': {
    as: USERS.adminA,
    body: {},
    params: { foreign: { id: ATTEMPTS.autoB.id }, missing: { id: MISSING } },
    untouched: (h) => h.pg.ownerQuery('select * from attempts order by id'),
  },
  'GET /api/v1/jobs/:id': {
    as: USERS.adminA,
    params: { foreign: { id: 'JOB' }, missing: { id: MISSING } },
    before: async (h) => {
      await issueIn(h, ATTEMPTS.autoB);
      const [job] = await h.pg.ownerQuery<{ id: string }>('select id from jobs');
      return { id: job.id };
    },
  },
  // Public by design: the signature, not a tenant, is the boundary.
  'GET /api/v1/public/verify/:publicId': {
    attack: (h) => foreignSignature(h, 'api/v1/public/verify'),
  },
  'GET /v/:publicId': { attack: (h) => foreignSignature(h, 'v') },
  'POST /api/v1/public/verify/:publicId/file-check': {
    attack: async (h) => {
      const { a, sigB } = await twoTenants(h);
      const path = `/api/v1/public/verify/${a}/file-check?sig=${sigB}`;
      expect((await h.upload(path, new Uint8Array([1]))).status).toBe(404);
    },
  },
  'GET /api/v1/public/lookup/:publicId': {
    attack: (h) => publicFieldsOnly(h, 'api/v1/public/lookup/'),
  },
  'GET /verify': { attack: (h) => publicFieldsOnly(h, 'verify?id=') },

  // Harness probes.
  'GET /api/v1/auth/probe': {},
  'GET /api/v1/probe/admin': { as: USERS.adminA },
  'GET /api/v1/probe/users/:id': {
    as: USERS.adminA,
    params: { foreign: { id: USERS.learnerB.id }, missing: { id: MISSING } },
  },
  'POST /api/v1/probe/ai': {},
  'POST /api/v1/probe/echo': { body: { n: 1 } },
  'GET /api/v1/probe/crash': {},
};

let h: Harness;
let routes: RouteInfo[];
const keyOf = (r: { method: string; path: string }) => `${r.method} ${r.path}`;
const gaps = (all: RouteInfo[], known: Record<string, Fixture>) =>
  all.flatMap((route) => {
    const fixture = known[keyOf(route)];
    if (!route.access) return []; // denied to everyone; proven below
    if (!fixture) return [`${keyOf(route)}: no fixture`];
    if (route.path.includes(':') && !fixture.params && !fixture.attack) {
      return [`${keyOf(route)}: takes IDs but has no foreign IDs to try`];
    }
    if ('publicBecause' in route.access && !fixture.attack) {
      return [`${keyOf(route)}: is public but has no attack`];
    }
    return [];
  });

beforeAll(async () => {
  h = await startHarness();
  routes = listRoutes(h.app.get(DiscoveryService, { strict: false }));
});
beforeEach(() => h.reset());
afterAll(() => h?.stop());

describe('coverage', () => {
  it('enumerates exactly the routes Express serves', () => {
    const { router } = h.app.getHttpAdapter().getInstance() as {
      router: { stack: { route?: { path: string; methods: Record<string, boolean> } }[] };
    };
    const served = router.stack.flatMap(({ route }) =>
      route ? Object.keys(route.methods).map((m) => `${m.toUpperCase()} ${route.path}`) : [],
    );
    expect(served.length).toBeGreaterThan(5);
    expect(routes.map(keyOf).sort()).toEqual(served.sort());
  });

  it('has a sufficient fixture for every route', () => {
    expect(gaps(routes, fixtures)).toEqual([]);
  });

  it('would fail for a new route without one', () => {
    const route = (path: string, access: RouteInfo['access']): RouteInfo => ({
      method: 'GET',
      path,
      access,
      spec: undefined,
    });
    const added = [
      route('/api/v1/new', { anyOf: ['session.use'] }),
      route('/api/v1/new/:id', { anyOf: ['session.use'] }),
      route('/api/v1/open', { publicBecause: 'x' }),
    ];
    expect(gaps(added, {})).toHaveLength(3);
    expect(gaps(added, { 'GET /api/v1/new/:id': {}, 'GET /api/v1/open': {} })).toHaveLength(3);
  });

  it('has no fixture for a route that does not exist', () => {
    const known = new Set(routes.map(keyOf));
    expect(Object.keys(fixtures).filter((k) => !known.has(k))).toEqual([]);
  });

  it('documents every route, with schemas for its parameters', () => {
    expect(() => buildOpenApi(routes)).not.toThrow();
  });
});

describe('attacks', () => {
  it('fail closed on every route', async () => {
    let attacked = 0;
    for (const route of routes) {
      const label = keyOf(route);
      const fixture = fixtures[label] ?? {};
      await h.reset();
      attacked += 1;
      if (fixture.attack) await fixture.attack(h);
      if (route.access && 'publicBecause' in route.access) continue;

      const fill = (values: Record<string, string> = {}) =>
        route.path.replace(/:(\w+)/g, (_, name: string) => values[name] ?? MISSING);
      const call = (slug: string | null, path: string, headers = {}) =>
        h.send(route.method, `${slug ? `/t/${slug}` : ''}${path}`, fixture.body, headers);
      const foreignIds = (await fixture.before?.(h)) ?? fixture.params?.foreign;
      const own = fill(foreignIds);
      const state = await fixture.untouched?.(h);
      const asA = await h.bearer(fixture.as ?? USERS.learnerA);
      const denied = route.access ? 401 : 403;

      expect((await call(TENANT_A.slug, own)).status, `${label} unauthenticated`).toBe(denied);
      for (const user of [USERS.learnerA, USERS.adminA]) {
        const res = await call(TENANT_B.slug, own, await h.bearer(user));
        expect(res.status, `${label} in B with A's ${user.role} token`).toBe(denied);
      }
      const platform = await call(TENANT_A.slug, own, await h.bearer(USERS.superAdmin));
      expect(platform.status, `${label} in A with a super-admin token`).toBe(denied);
      const noTenant = await call(null, own, asA);
      expect(noTenant.status, `${label} without a tenant`).toBeGreaterThanOrEqual(400);

      if (fixture.params) {
        const foreign = await call(TENANT_A.slug, own, asA);
        const missing = await call(TENANT_A.slug, fill(fixture.params.missing), asA);
        expect(foreign.status, `${label} with B's IDs`).toBe(404);
        expect(foreign.body, `${label} reveals that B's ID exists`).toEqual(missing.body);
      }
      expect(await fixture.untouched?.(h), `${label} changed B's data`).toEqual(state);
    }
    expect(attacked).toBe(routes.length);
  });
});
