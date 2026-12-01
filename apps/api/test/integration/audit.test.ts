import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createAppDb, createPlatformDb } from '@certiflow/db';
import { ATTEMPTS, SEED_PASSWORD, TENANT_A, USERS } from '@certiflow/db/seed/fixtures';
import { writeAudit } from '@certiflow/domain';
import { startHarness, type Harness } from '../setup.js';

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
beforeEach(() => h.reset());
afterAll(() => h?.stop());

const A = `/t/${TENANT_A.slug}/api/v1`;
interface Row {
  tenant_id: string | null;
  actor_id: string | null;
  action: string;
  target_type: string;
  target_id: string | null;
  metadata_json: Record<string, unknown>;
  ip_hash: string | null;
  created_at: Date;
}
const entries = () => h.pg.ownerQuery<Row>('select * from audit_logs order by created_at, id');
const login = (email: string, password = SEED_PASSWORD) =>
  h.post(`${A}/auth/login`, { email, password });

const issue = async () => {
  const auth = await h.bearer(USERS.adminA);
  const res = await h.post(`${A}/attempts/${ATTEMPTS.manualA.id}/issue`, {}, auth);
  return (res.body as { credentialId: string }).credentialId;
};
const onCredential = async (id: string, action: string, body: object) =>
  h.post(`${A}/credentials/${id}/${action}`, body, await h.bearer(USERS.adminA));

/**
 * FR-032 events. Each story moves its events from `it.todo` to a case here.
 * Every case performs the action through the API and names the entry it must leave.
 */
const events: Record<string, { act: () => Promise<unknown>; expected: Partial<Row> }> = {
  'sign-in': {
    act: () => login(USERS.learnerA.email),
    expected: { action: 'auth.login', tenant_id: TENANT_A.id, actor_id: USERS.learnerA.id },
  },
  'failed sign-in': {
    act: () => login(USERS.learnerA.email, 'wrong'),
    expected: { action: 'auth.login_failed', tenant_id: TENANT_A.id, target_id: USERS.learnerA.id },
  },
  'failed sign-in for an unknown user': {
    act: () => login('nobody@example.test'),
    expected: { action: 'auth.login_failed', tenant_id: TENANT_A.id, actor_id: null },
  },
  lockout: {
    act: async () => {
      for (let i = 0; i < 6; i++) await login(USERS.learnerA.email, 'wrong');
    },
    expected: { action: 'auth.locked_out', tenant_id: TENANT_A.id },
  },
  'sign-out': {
    act: async () => (await h.login(USERS.learnerA)).logout(),
    expected: { action: 'auth.logout', actor_id: USERS.learnerA.id },
  },
  'refresh-token reuse': {
    act: async () => {
      const s = await h.login(USERS.learnerA);
      await s.refresh();
      await s.refresh();
    },
    expected: { action: 'auth.token_reuse', target_id: USERS.learnerA.id },
  },
  issuance: {
    act: () => issue(),
    expected: { action: 'credential.issue', tenant_id: TENANT_A.id, actor_id: USERS.adminA.id },
  },
  revocation: {
    act: async () => onCredential(await issue(), 'revoke', { reason: 'x' }),
    expected: { action: 'credential.revoke', actor_id: USERS.adminA.id },
  },
  reissue: {
    act: async () => onCredential(await issue(), 'reissue', {}),
    expected: { action: 'credential.reissue', actor_id: USERS.adminA.id },
  },
  'super-admin sign-in': {
    act: () => h.login(USERS.superAdmin),
    expected: { action: 'auth.login', tenant_id: null, actor_id: USERS.superAdmin.id },
  },
};

describe('FR-032 audit entries', () => {
  it.each(Object.keys(events))('%s', async (name) => {
    const { act, expected } = events[name];
    await act();
    const rows = await entries();
    expect(rows).toContainEqual(expect.objectContaining(expected));
  });

  for (const event of [
    'role change',
    'publishing',
    'approval',
    'export',
    'impersonation',
    'tenant change',
  ]) {
    it.todo(`${event} (added by the story that introduces it)`);
  }

  it('records when, from where (keyed hash only), and nothing secret', async () => {
    await login(USERS.learnerA.email, 'wrong-Passw0rd');
    await login(USERS.learnerA.email);
    const rows = await entries();
    expect(rows).toHaveLength(2);
    const text = JSON.stringify(rows);
    for (const secret of ['wrong-Passw0rd', SEED_PASSWORD, '127.0.0.1', '::1', 'argon2']) {
      expect(text).not.toContain(secret);
    }
    for (const r of rows) {
      expect(r.ip_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(r.created_at).toBeInstanceOf(Date);
    }
  });

  it('redacts secrets in metadata at any depth', async () => {
    const db = createAppDb(h.pg.appUrl, { max: 1 });
    await db.withTenant(TENANT_A.id, (tx) =>
      writeAudit(tx, {
        tenantId: TENANT_A.id,
        action: 'role.change',
        targetType: 'user',
        metadata: {
          before: { role: 'learner', password_hash: 'p1' },
          list: [{ refreshToken: 't1' }],
          Authorization: 'a1',
          totpSecret: 's1',
        },
      }),
    );
    await db.close();
    const [row] = await entries();
    expect(row.metadata_json).toEqual({
      before: { role: 'learner', password_hash: '[redacted]' },
      list: [{ refreshToken: '[redacted]' }],
      Authorization: '[redacted]',
      totpSecret: '[redacted]',
    });
  });

  it('is written in the caller’s transaction, so it cannot outlive a rollback', async () => {
    const platform = createPlatformDb(h.pg.platformUrl, { max: 1 });
    await expect(
      platform.transaction(async (tx) => {
        await writeAudit(tx, { tenantId: null, action: 'tenant.create', targetType: 'tenant' });
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
    await platform.close();
    expect(await entries()).toEqual([]);
  });
});
