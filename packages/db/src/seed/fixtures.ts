import { randomBytes } from 'node:crypto';
import { hash } from '@node-rs/argon2';
import pg from 'pg';

/** Two tenants with every role, for tests and local sign-in. Never for production. */
export const SEED_PASSWORD = 'local-only-demo-password';
export const TENANT_A = {
  id: 'a0000000-0000-4000-8000-000000000001',
  slug: 'acme',
  name: 'Acme Clinics',
};
export const TENANT_B = {
  id: 'b0000000-0000-4000-8000-000000000001',
  slug: 'globex',
  name: 'Globex Training',
};

const user = (
  n: string,
  tenantId: string | null,
  email: string,
  role: string,
  status = 'active',
) => ({
  id: `${n}-0000-4000-8000-000000000002`,
  tenantId,
  email,
  name: email.split('@')[0] ?? email,
  role,
  status,
});

// The same address on both admins proves accounts are per tenant (R5).
export const USERS = {
  learnerA: user('a1000000', TENANT_A.id, 'learner@acme.test', 'learner'),
  otherLearnerA: user('a5000000', TENANT_A.id, 'learner2@acme.test', 'learner'),
  instructorA: user('a2000000', TENANT_A.id, 'instructor@acme.test', 'instructor'),
  adminA: user('a3000000', TENANT_A.id, 'admin@shared.test', 'tenant_admin'),
  deactivatedA: user('a4000000', TENANT_A.id, 'former@acme.test', 'learner', 'deactivated'),
  learnerB: user('b1000000', TENANT_B.id, 'learner@globex.test', 'learner'),
  instructorB: user('b2000000', TENANT_B.id, 'instructor@globex.test', 'instructor'),
  adminB: user('b3000000', TENANT_B.id, 'admin@shared.test', 'tenant_admin'),
  superAdmin: user('c1000000', null, 'super@certiflow.test', 'super_admin'),
};
export type FixtureUser = (typeof USERS)[keyof typeof USERS];

export const PROGRAMS = {
  autoA: {
    id: 'a1000000-0000-4000-8000-000000000003',
    tenantId: TENANT_A.id,
    mode: 'auto',
    title: 'Annual Safety Training',
  },
  manualA: {
    id: 'a2000000-0000-4000-8000-000000000003',
    tenantId: TENANT_A.id,
    mode: 'manual',
    title: 'Infection Control',
  },
  autoB: {
    id: 'b1000000-0000-4000-8000-000000000003',
    tenantId: TENANT_B.id,
    mode: 'auto',
    title: 'Forklift Basics',
  },
};
const attempt = (n: string, user: { id: string }, program: (typeof PROGRAMS)['autoA']) => ({
  id: `${n}-0000-4000-8000-000000000005`,
  enrollmentId: `${n}-0000-4000-8000-000000000004`,
  userId: user.id,
  programId: program.id,
  programTitle: program.title,
  tenantId: program.tenantId,
});
/** Finalized passing attempts, with every module completed. */
export const ATTEMPTS = {
  autoA: attempt('a1000000', USERS.learnerA, PROGRAMS.autoA),
  manualA: attempt('a2000000', USERS.learnerA, PROGRAMS.manualA),
  autoB: attempt('b1000000', USERS.learnerB, PROGRAMS.autoB),
};
const moduleId = (programId: string) => programId.replace(/3$/, '6');

async function seedLearning(client: pg.Client) {
  for (const p of Object.values(PROGRAMS)) {
    await client.query(
      `insert into programs (id, tenant_id, title, pass_score, validity_months, issuance_mode, status)
       values ($1, $2, $3, 80, 12, $4, 'published') on conflict do nothing`,
      [p.id, p.tenantId, p.title, p.mode],
    );
    await client.query(
      `insert into modules (id, tenant_id, program_id, title, "order", content)
       values ($1, $2, $3, 'Module 1', 0, 'Content') on conflict do nothing`,
      [moduleId(p.id), p.tenantId, p.id],
    );
  }
  for (const a of Object.values(ATTEMPTS)) await insertAttempt(client, a);
}

async function insertAttempt(client: pg.Client, a: (typeof ATTEMPTS)['autoA'], state = 'none') {
  await client.query(
    `insert into enrollments (id, tenant_id, user_id, program_id, program_version, status, progress_json)
     values ($1, $2, $3, $4, 1, 'passed', $5) on conflict do nothing`,
    [
      a.enrollmentId,
      a.tenantId,
      a.userId,
      a.programId,
      JSON.stringify({ completedModuleIds: [moduleId(a.programId)] }),
    ],
  );
  await client.query(
    `insert into attempts (id, tenant_id, enrollment_id, status, score, passed, submitted_at, issuance_state)
     values ($1, $2, $3, 'finalized', 90, true, now(), $4) on conflict do nothing`,
    [a.id, a.tenantId, a.enrollmentId, state],
  );
}

const withClient = async (ownerUrl: string, fn: (client: pg.Client) => Promise<void>) => {
  const client = new pg.Client({ connectionString: ownerUrl });
  await client.connect();
  try {
    await fn(client);
  } finally {
    await client.end();
  }
};

/** Removes everything issuance creates. Tests only. */
export const resetCredentials = (ownerUrl: string) =>
  withClient(ownerUrl, async (client) => {
    for (const table of [
      'verification_logs',
      'credentials',
      'usage_counters',
      'attempts',
      'enrollments',
    ]) {
      await client.query(`delete from ${table}`);
    }
  });

/** A new learner with a passing attempt awaiting an admin, for repeatable browser tests. */
export async function addWaitingAttempt(ownerUrl: string, password = SEED_PASSWORD) {
  const n = randomBytes(4).toString('hex');
  const learner = {
    id: `${n}-0000-4000-8000-000000000002`,
    email: `e2e-${n}@acme.test`,
    name: `E2E Learner ${n}`,
  };
  const passwordHash = await hash(password);
  await withClient(ownerUrl, async (client) => {
    await client.query(
      `insert into users (id, tenant_id, email, name, password_hash, role, status)
       values ($1, $2, $3, $4, $5, 'learner', 'active')`,
      [learner.id, TENANT_A.id, learner.email, learner.name, passwordHash],
    );
    await insertAttempt(client, attempt(n, learner, PROGRAMS.manualA), 'awaiting_admin');
  });
  return learner;
}

let cachedHash: Promise<string> | undefined;

/** Idempotent. `password` defaults to the well-known test password. */
export async function seedFixtures(ownerUrl: string, password = SEED_PASSWORD): Promise<void> {
  const passwordHash =
    password === SEED_PASSWORD ? await (cachedHash ??= hash(password)) : await hash(password);
  const client = new pg.Client({ connectionString: ownerUrl });
  await client.connect();
  try {
    await client.query('begin');
    for (const t of [TENANT_A, TENANT_B]) {
      await client.query(
        `insert into tenants (id, slug, name, plan, region, status)
         values ($1, $2, $3, 'pro', 'eu', 'active')
         on conflict (id) do update set status = 'active', plan = 'pro', quotas_json = '{}'`,
        [t.id, t.slug, t.name],
      );
    }
    for (const u of Object.values(USERS)) {
      await client.query(
        `insert into users (id, tenant_id, email, name, password_hash, role, status, email_verified_at)
         values ($1, $2, $3, $4, $5, $6, $7, now())
         on conflict (id) do update set password_hash = $5, role = $6, status = $7, name = $4`,
        [u.id, u.tenantId, u.email, u.name, passwordHash, u.role, u.status],
      );
    }
    await client.query(
      `insert into signing_keys (version, state) values (1, 'active') on conflict do nothing`,
    );
    await seedLearning(client);
    await client.query('commit');
  } finally {
    await client.end();
  }
}
