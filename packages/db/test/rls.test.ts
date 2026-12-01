import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAppDb, createPlatformDb, type AppDb, type PlatformDb } from '../src/index.js';
import { startPostgres, type TestPostgres } from '../src/testing.js';
import {
  ATTEMPTS,
  PROGRAMS,
  seedFixtures,
  TENANT_A,
  TENANT_B,
  USERS,
} from '../src/seed/fixtures.js';

let pg: TestPostgres;
let app: AppDb;
let platform: PlatformDb;

beforeAll(async () => {
  pg = await startPostgres();
  await seedFixtures(pg.ownerUrl);
  // A single connection makes any context leak visible to the next transaction.
  app = createAppDb(pg.appUrl, { max: 1 });
  platform = createPlatformDb(pg.platformUrl, { max: 1 });
});
afterAll(async () => {
  await app?.close();
  await platform?.close();
  await pg?.stop();
});

const tenantTables = [
  'users',
  'sessions',
  'account_tokens',
  'invitations',
  'jobs',
  'notifications',
  'audit_logs',
  'usage_counters',
  'programs',
  'modules',
  'enrollments',
  'attempts',
  'credentials',
  'verification_logs',
];

describe('row-level security', () => {
  it('is enabled and forced on every table with a tenant_id', async () => {
    const rows = await pg.ownerQuery<{ relname: string; ok: boolean }>(
      `select c.relname, c.relrowsecurity and c.relforcerowsecurity as ok
       from pg_class c join pg_attribute a on a.attrelid = c.oid
       where a.attname = 'tenant_id' and not a.attisdropped and c.relkind = 'r'`,
    );
    expect(rows.map((r) => r.relname).sort()).toEqual([...tenantTables].sort());
    expect(rows.filter((r) => !r.ok)).toEqual([]);
  });

  it.each(tenantTables)('returns no rows from %s without tenant context', async (table) => {
    const n = await app.unsafeWithoutTenant((tx) =>
      tx.execute(sql.raw(`select count(*)::int as n from ${table}`)),
    );
    expect(n.rows[0]).toEqual({ n: 0 });
  });

  it('shows only the current tenant', async () => {
    const users = await app.withTenant(TENANT_A.id, (tx) =>
      tx.execute(sql`select distinct tenant_id from users`),
    );
    expect(users.rows).toEqual([{ tenant_id: TENANT_A.id }]);
    const tenants = await app.withTenant(TENANT_A.id, (tx) =>
      tx.execute(sql`select id from tenants`),
    );
    expect(tenants.rows).toEqual([{ id: TENANT_A.id }]);
  });

  it('rejects cross-tenant inserts', async () => {
    await expect(
      app.withTenant(TENANT_A.id, (tx) =>
        tx.execute(sql`insert into users (tenant_id, email, name, role, status)
          values (${TENANT_B.id}, 'x@example.test', 'X', 'learner', 'active')`),
      ),
    ).rejects.toThrow();
  });

  it('cannot update another tenant’s rows or move a row across tenants', async () => {
    const touched = await app.withTenant(TENANT_A.id, (tx) =>
      tx.execute(sql`update users set name = 'hacked' where id = ${USERS.learnerB.id}`),
    );
    expect(touched.rowCount).toBe(0);
    await expect(
      app.withTenant(TENANT_A.id, (tx) =>
        tx.execute(
          sql`update users set tenant_id = ${TENANT_B.id} where id = ${USERS.learnerA.id}`,
        ),
      ),
    ).rejects.toThrow();
  });

  it('rejects children pointing at another tenant’s parent', async () => {
    await expect(
      app.withTenant(TENANT_A.id, (tx) =>
        tx.execute(sql`insert into notifications (tenant_id, user_id, type, payload_json)
          values (${TENANT_A.id}, ${USERS.learnerB.id}, 'invitation', '{}')`),
      ),
    ).rejects.toThrow();
  });

  it('does not retain context on a pooled connection, even after a failure', async () => {
    const context = () =>
      app.unsafeWithoutTenant((tx) =>
        tx.execute(sql`select coalesce(current_setting('app.tenant_id', true), '') as t`),
      );
    await app.withTenant(TENANT_A.id, (tx) => tx.execute(sql`select 1`));
    expect((await context()).rows).toEqual([{ t: '' }]);
    await expect(
      app.withTenant(TENANT_A.id, () => Promise.reject(new Error('boom'))),
    ).rejects.toThrow('boom');
    expect((await context()).rows).toEqual([{ t: '' }]);
  });

  it('rejects a malformed tenant ID before opening a transaction', async () => {
    await expect(app.withTenant("' or true --", (tx) => tx.execute(sql`select 1`))).rejects.toThrow(
      /tenant/i,
    );
  });
});

describe('restricted roles', () => {
  it('cannot bypass RLS, own tables, or assume privileged roles', async () => {
    const roles = await pg.ownerQuery<{ rolname: string }>(
      `select rolname from pg_roles
       where rolname in ('app_user', 'platform_user', 'verifier_user')
         and (rolbypassrls or rolsuper or rolcreaterole or rolcreatedb)`,
    );
    expect(roles).toEqual([]);
    const memberships = await pg.ownerQuery(
      `select 1 from pg_auth_members m join pg_roles r on r.oid = m.member
       where r.rolname in ('app_user', 'platform_user', 'verifier_user')`,
    );
    expect(memberships).toEqual([]);
  });

  it('platform_user reads only null-tenant users and sessions', async () => {
    const users = await platform.transaction((tx) =>
      tx.execute(sql`select distinct tenant_id from users`),
    );
    expect(users.rows).toEqual([{ tenant_id: null }]);
    await pg.ownerQuery(
      `insert into sessions (tenant_id, user_id, family_id, token_hash, device, expires_at)
       values ($1, $2, gen_random_uuid(), 'rls-test', 'test', now() + interval '1 day')`,
      [TENANT_A.id, USERS.learnerA.id],
    );
    const sessions = await platform.transaction((tx) =>
      tx.execute(sql`select 1 from sessions where token_hash = 'rls-test'`),
    );
    expect(sessions.rows).toEqual([]);
  });

  it.each(['account_tokens', 'invitations', 'jobs', 'notifications', 'usage_counters'])(
    'platform_user has no access to %s',
    async (table) => {
      await expect(
        platform.transaction((tx) => tx.execute(sql.raw(`select 1 from ${table}`))),
      ).rejects.toThrow();
    },
  );

  it('platform_user cannot read audit_logs directly, and inserts only null-tenant rows', async () => {
    await expect(
      platform.transaction((tx) => tx.execute(sql`select 1 from audit_logs`)),
    ).rejects.toThrow();
    const insert = (tenant: string | null) =>
      platform.transaction((tx) =>
        tx.execute(sql`insert into audit_logs (tenant_id, action, target_type)
          values (${tenant}, 'tenant.create', 'tenant')`),
      );
    await insert(null);
    await expect(insert(TENANT_A.id)).rejects.toThrow();
  });

  it('verifier_user can read no table', async () => {
    const readable = await pg.ownerQuery(
      `select table_name from information_schema.table_privileges where grantee = 'verifier_user'`,
    );
    expect(readable).toEqual([]);
  });

  it('every SECURITY DEFINER function has a fixed search_path and no PUBLIC execute', async () => {
    const bad = await pg.ownerQuery(
      `select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.prosecdef
         and (not coalesce(p.proconfig::text like '%search_path=pg_catalog, pg_temp%', false)
              or has_function_privilege('public', p.oid, 'execute'))`,
    );
    expect(bad).toEqual([]);
  });
});

describe('cross-tenant functions', () => {
  it('lets only platform_user search audit entries, filtered and paged newest first', async () => {
    await pg.ownerQuery(
      `insert into audit_logs (tenant_id, action, target_type, created_at)
       select t, 'search.test', 'x', now() + n * interval '1 second'
       from unnest($1::uuid[]) t, generate_series(1, 2) n`,
      [[TENANT_A.id, TENANT_B.id]],
    );
    const search = (args: string) =>
      sql.raw(`select * from search_audit_logs(p_action => 'search.test'${args})`);
    const run = async (args: string) =>
      (await platform.transaction((tx) => tx.execute(search(args)))).rows;

    const all = await run('');
    expect(new Set(all.map((r) => r.tenant_id))).toEqual(new Set([TENANT_A.id, TENANT_B.id]));
    expect(await run(`, p_tenant_id => '${TENANT_A.id}'`)).toHaveLength(2);
    const first = await run(', p_limit => 3');
    const { id } = first[2];
    const rest = await run(
      `, p_before_id => '${String(id)}', p_before => (select created_at from search_audit_logs(
        p_action => 'search.test') where id = '${String(id)}')`,
    );
    expect([...first, ...rest].map((r) => r.id)).toEqual(all.map((r) => r.id));

    await expect(app.withTenant(TENANT_A.id, (tx) => tx.execute(search('')))).rejects.toThrow();
  });

  it('resolves a slug and lists tenants without exposing more than that', async () => {
    const found = await app.resolveTenant(TENANT_A.slug);
    expect(found).toEqual({ ...TENANT_A, status: 'active' });
    expect(await app.resolveTenant('nope')).toBeNull();
    expect((await app.listTenantIds()).sort()).toEqual([TENANT_A.id, TENANT_B.id].sort());
  });
});

describe('credentials', () => {
  const owner = (text: string) => pg.ownerQuery(text);
  const insert = (status = 'valid', id = 'AAAA') =>
    owner(`insert into credentials (tenant_id, public_id, user_id, program_id, attempt_id, issued_at,
        key_version, status, revoked_at)
      values ('${TENANT_A.id}', 'CF-2026-0000-0000-0000-${id}', '${USERS.learnerA.id}',
        '${PROGRAMS.autoA.id}', '${ATTEMPTS.autoA.id}', now(), 1, '${status}',
        ${status === 'revoked' ? 'now()' : 'null'})`);

  it('allow one per attempt that is not revoked, and never leave revoked', async () => {
    await insert('revoked', 'AAAA');
    await insert('valid', 'BBBB');
    await expect(insert('expired', 'CCCC')).rejects.toThrow(/credentials_attempt/);
    await expect(
      owner(`update credentials set status = 'valid', revoked_at = null where status = 'revoked'`),
    ).rejects.toThrow(/terminal/);
  });

  it('let verifier_user run one function, which app_user cannot', async () => {
    const callable = await owner(
      `select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where nspname = 'public' and has_function_privilege('verifier_user', p.oid, 'execute')
         and prosecdef`,
    );
    expect(callable).toEqual([{ proname: 'verify_credential' }]);
    await expect(
      app.withTenant(TENANT_A.id, (tx) =>
        tx.execute(sql`select verify_credential('x', '{}', '{}', true, null, null, null)`),
      ),
    ).rejects.toThrow();
  });

  it('are withheld by the database itself unless the matching version is the record’s own', async () => {
    const call = async (known: string, matching: string) =>
      (
        await owner(`select verify_credential('CF-2026-0000-0000-0000-BBBB', '${known}', '${matching}',
          false, null, null, null) as r`)
      )[0].r;
    expect(await call('{1,2}', '{}')).toEqual({ status: 'invalid' });
    expect(await call('{1,2}', '{2}')).toEqual({ status: 'invalid' });
    expect(await call('{1,2}', '{1}')).toMatchObject({ status: 'valid' });
    await expect(call('{2}', '{2}')).rejects.toThrow(/not loaded/);
  });
});

describe('audit_logs', () => {
  it.each(["update audit_logs set action = 'x'", 'delete from audit_logs', 'truncate audit_logs'])(
    'denies "%s" to every role, including the owner',
    async (statement) => {
      await app.withTenant(TENANT_A.id, (tx) =>
        tx.execute(sql`insert into audit_logs (tenant_id, action, target_type)
          values (${TENANT_A.id}, 'auth.login', 'user')`),
      );
      await expect(
        app.withTenant(TENANT_A.id, (tx) => tx.execute(sql.raw(statement))),
      ).rejects.toThrow();
      await expect(platform.transaction((tx) => tx.execute(sql.raw(statement)))).rejects.toThrow();
      await expect(pg.ownerQuery(statement)).rejects.toThrow(/append-only/);
    },
  );
});
