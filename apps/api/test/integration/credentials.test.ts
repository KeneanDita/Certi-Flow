import { createHash } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ATTEMPTS, TENANT_A, USERS } from '@certiflow/db/seed/fixtures';
import { createVerifierDb } from '@certiflow/db';
import { issueForAttempt, rotateKey } from '@certiflow/domain';
import { createLogger, createTestTransport, type Storage } from '@certiflow/platform';
import { signCredential } from '@certiflow/shared/credentials';
import { createCertificateProcessor } from '../../../worker/src/processors/certificate.processor.js';
import { createReissueProcessor } from '../../../worker/src/processors/reissue.processor.js';
import { runJob } from '../../../worker/src/run-job.js';
import { reconcileCertificates } from '../../../worker/src/schedules/certificate-outbox.js';
import { expireAndRemind } from '../../../worker/src/schedules/expiry.js';
import { issueHeld } from '../../../worker/src/schedules/held-issuance.js';
import { startHarness, type Harness } from '../setup.js';

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
beforeEach(() => h.reset());
afterAll(() => h?.stop());

const A = `/t/${TENANT_A.slug}/api/v1`;
const PUBLIC = '/api/v1/public';
const PDF = new TextEncoder().encode('%PDF-1.7 fake');

interface Row {
  id: string;
  public_id: string;
  status: string;
  holder_name: string;
  issued_at: Date;
  expires_at: Date | null;
  file_key: string | null;
  file_hash: string | null;
  key_version: number;
  previous_credential_id: string | null;
  revoke_reason: string | null;
}
const rows = () =>
  h.pg.ownerQuery<Row>('select * from credentials order by issued_at, status desc');
const row = async (id: string) =>
  (await h.pg.ownerQuery<Row>('select * from credentials where id = $1', [id]))[0];
const jobsOf = (type: string) =>
  h.pg.ownerQuery<{ id: string; status: string; payload_json: Record<string, never> }>(
    'select * from jobs where type = $1 order by created_at',
    [type],
  );
const attemptState = async (id: string = ATTEMPTS.autoA.id) =>
  (
    await h.pg.ownerQuery<{ issuance_state: string }>('select * from attempts where id = $1', [id])
  )[0].issuance_state;
const auto = (attemptId = ATTEMPTS.autoA.id, tenantId = TENANT_A.id) =>
  h.db.withTenant(tenantId, (tx) => issueForAttempt(tx, { tenantId, attemptId, trigger: 'auto' }));
const issue = async () => {
  const r = await auto();
  if (r.outcome !== 'issued') throw new Error(r.outcome);
  return row(r.credentialId);
};
const certificateProcessor = (storage: Storage = h.storage, render = async () => PDF) =>
  createCertificateProcessor({
    storage,
    renderer: { certificate: render },
    keys: h.keys,
    publicUrl: 'https://cf.test',
  });
const runCertificates = async (processor = certificateProcessor()) => {
  for (const job of await jobsOf('certificate')) {
    if (job.status === 'queued')
      await runJob({ db: h.db }, { jobId: job.id, tenantId: TENANT_A.id }, processor);
  }
};
const sigOf = (c: Row) => signCredential(c.public_id, c.key_version, h.keys);
const verify = (c: Row, sig = sigOf(c)) => h.get(`${PUBLIC}/verify/${c.public_id}?sig=${sig}`);
const admin = () => h.bearer(USERS.adminA);
const learner = () => h.bearer(USERS.learnerA);
const setQuota = (n: number) =>
  h.pg.ownerQuery(`update tenants set quotas_json = $1`, [JSON.stringify({ credentials: n })]);

describe('issuance', () => {
  it('issues automatically, once, with audit and a certificate job', async () => {
    const c = await issue();
    expect(c).toMatchObject({ status: 'valid', holder_name: USERS.learnerA.name, key_version: 1 });
    expect(c.expires_at).not.toBeNull();
    expect(await attemptState()).toBe('issued');
    expect(await auto()).toEqual({ outcome: 'issued', credentialId: c.id });
    expect(await rows()).toHaveLength(1);
    expect(await jobsOf('certificate')).toHaveLength(1);
    const audit = await h.pg.ownerQuery(
      `select * from audit_logs where action = 'credential.issue'`,
    );
    expect(audit).toHaveLength(1);
  });

  it('issues one credential under concurrency', async () => {
    const results = await Promise.all(Array.from({ length: 8 }, () => auto()));
    expect(new Set(results.map((r) => JSON.stringify(r))).size).toBe(1);
    expect(await rows()).toHaveLength(1);
    expect(
      await h.pg.ownerQuery(`select used::int from usage_counters where metric = 'credentials'`),
    ).toEqual([{ used: 1 }]);
  });

  it('commits or rolls back with the caller', async () => {
    await expect(
      h.db.withTenant(TENANT_A.id, async (tx) => {
        await issueForAttempt(tx, {
          tenantId: TENANT_A.id,
          attemptId: ATTEMPTS.autoA.id,
          trigger: 'auto',
        });
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
    expect(await rows()).toEqual([]);
    expect(await jobsOf('certificate')).toEqual([]);
  });

  it.each([
    ['not finalized', `update attempts set status = 'pending_review', passed = null`],
    ['failed', `update attempts set passed = false`],
    ['missing a module', `update enrollments set progress_json = '{}'`],
    ['held by an erased user', `update users set status = 'deleted' where role = 'learner'`],
  ])('refuses an attempt that is %s', async (_, statement) => {
    await h.pg.ownerQuery(statement);
    await expect(auto()).rejects.toMatchObject({ code: 'not_eligible' });
    expect(await rows()).toEqual([]);
  });

  it('waits for an admin in manual programs', async () => {
    expect(await auto(ATTEMPTS.manualA.id)).toEqual({ outcome: 'awaiting_admin' });
    expect(await attemptState(ATTEMPTS.manualA.id)).toBe('awaiting_admin');
    const waiting = await h.get(`${A}/attempts?issuance=awaiting_admin`, await admin());
    expect(waiting.body.items).toMatchObject([
      { id: ATTEMPTS.manualA.id, holderName: USERS.learnerA.name },
    ]);
    const res = await h.post(`${A}/attempts/${ATTEMPTS.manualA.id}/issue`, {}, await admin());
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ outcome: 'issued', jobId: expect.any(String) });
    const job = await h.get(`${A}/jobs/${res.body.jobId}`, await admin());
    expect(job.body).toMatchObject({ type: 'certificate', status: 'queued' });
  });

  it('holds issuance when quota is exhausted, then issues when it allows', async () => {
    await setQuota(0);
    expect(await auto()).toEqual({ outcome: 'held_quota' });
    expect(await attemptState()).toBe('held_quota');
    await issueHeld({ db: h.db }, TENANT_A.id);
    expect(await rows()).toEqual([]);
    await setQuota(1);
    await issueHeld({ db: h.db }, TENANT_A.id);
    expect(await rows()).toHaveLength(1);
    expect(await attemptState()).toBe('issued');
  });

  it('the sweep honors an admin’s earlier confirmation, and one bad attempt cannot block it', async () => {
    await setQuota(0);
    await h.post(`${A}/attempts/${ATTEMPTS.manualA.id}/issue`, {}, await admin());
    await auto();
    await setQuota(5);
    await h.pg.ownerQuery(`update attempts set passed = false where id = $1`, [ATTEMPTS.autoA.id]);
    await issueHeld({ db: h.db }, TENANT_A.id);
    expect(await attemptState(ATTEMPTS.manualA.id)).toBe('issued');
    expect(await attemptState()).toBe('held_quota');
  });

  it('uses an existing reservation instead of reserving again', async () => {
    await setQuota(0);
    const result = await h.db.withTenant(TENANT_A.id, (tx) =>
      issueForAttempt(tx, {
        tenantId: TENANT_A.id,
        attemptId: ATTEMPTS.autoA.id,
        trigger: 'manual',
        reservation: { metric: 'credentials', period: '2026-12', amount: 10 },
      }),
    );
    expect(result.outcome).toBe('issued');
  });

  it('is limited to admins', async () => {
    const res = await h.post(`${A}/attempts/${ATTEMPTS.manualA.id}/issue`, {}, await learner());
    expect(res.status).toBe(403);
  });
});

describe('certificate job', () => {
  it('stores the file, its hash, and one notification', async () => {
    const c = await issue();
    await runCertificates();
    const done = await row(c.id);
    expect(done.file_hash).toBe(createHash('sha256').update(PDF).digest('hex'));
    expect(await h.storage.get(TENANT_A.id, done.file_key as string)).toEqual(PDF);
    expect(await jobsOf('notify')).toMatchObject([
      { payload_json: { event: 'credential_issued' } },
    ]);
  });

  it('is keyed by credential and template, so sweeps and repeats add nothing', async () => {
    await issue();
    await reconcileCertificates({ db: h.db }, TENANT_A.id);
    await reconcileCertificates({ db: h.db }, TENANT_A.id);
    expect(await jobsOf('certificate')).toHaveLength(1);
    await runCertificates();
    const [before] = await rows();
    await h.pg.ownerQuery(`update jobs set status = 'queued' where type = 'certificate'`);
    await runCertificates();
    expect((await rows())[0].file_key).toBe(before.file_key);
    expect(h.storage.keys()).toHaveLength(1);
    expect(await jobsOf('notify')).toHaveLength(1);
  });

  it('is recovered by the sweep when its row is missing', async () => {
    await issue();
    await h.pg.ownerQuery('delete from jobs');
    await reconcileCertificates({ db: h.db }, TENANT_A.id);
    expect(await jobsOf('certificate')).toHaveLength(1);
  });

  it('leaves no untracked file after a crash following upload', async () => {
    const c = await issue();
    const crashing: Storage = {
      ...h.storage,
      put: async (...args: Parameters<Storage['put']>) => {
        await h.storage.put(...args);
        throw new Error('crash after upload');
      },
    };
    await expect(runCertificates(certificateProcessor(crashing))).rejects.toThrow('crash');
    const tracked = (await jobsOf('certificate'))[0].payload_json as unknown as {
      fileKeys: string[];
    };
    expect(tracked.fileKeys).toEqual(h.storage.keys());
    await runCertificates();
    expect(h.storage.keys()).toEqual([(await row(c.id)).file_key]);
  });

  it('stays consistent when two runs overlap', async () => {
    const c = await issue();
    const [job] = await jobsOf('certificate');
    const ref = { jobId: job.id, tenantId: TENANT_A.id };
    let n = 0;
    const distinct = certificateProcessor(h.storage, async () =>
      new TextEncoder().encode(`%PDF ${n++}`),
    );
    await Promise.all([runJob({ db: h.db }, ref, distinct), runJob({ db: h.db }, ref, distinct)]);
    const done = await row(c.id);
    expect(h.storage.keys()).toEqual([done.file_key]);
    const stored = await h.storage.get(TENANT_A.id, done.file_key as string);
    expect(createHash('sha256').update(stored).digest('hex')).toBe(done.file_hash);
  });

  it('gives the renderer branding and a verification link that verifies', async () => {
    await h.pg.ownerQuery(`update tenants set branding_json = $1 where id = $2`, [
      JSON.stringify({ issuerName: 'Acme Official', primaryColor: '#0f766e' }),
      TENANT_A.id,
    ]);
    const c = await issue();
    const render = vi.fn(async (_: unknown) => PDF);
    await runCertificates(certificateProcessor(h.storage, render as never));
    const data = render.mock.calls[0][0] as { verifyUrl: string };
    expect(data).toMatchObject({
      issuer: 'Acme Official',
      primaryColor: '#0f766e',
      publicId: c.public_id,
    });
    const link = new URL(data.verifyUrl);
    expect(link.origin).toBe('https://cf.test');
    expect((await h.get(link.pathname + link.search)).body).toContain('Valid');
  });
});

describe('list and download', () => {
  const list = async (auth: Record<string, string>, query = '') =>
    h.get(`${A}/credentials${query}`, auth);

  it('shows learners only their own, without the private reason', async () => {
    const c = await issue();
    await h.post(`${A}/credentials/${c.id}/revoke`, { reason: 'private-reason' }, await admin());
    const mine = await list(await learner());
    expect(mine.body.items).toMatchObject([{ id: c.id, status: 'revoked' }]);
    expect(JSON.stringify(mine.body)).not.toContain('private-reason');
    expect(JSON.stringify((await list(await admin())).body)).toContain('private-reason');
    expect((await list(await h.bearer(USERS.otherLearnerA))).body.items).toEqual([]);
  });

  it('searches, filters by live status, and pages', async () => {
    await issue();
    await auto(ATTEMPTS.manualA.id);
    await h.post(`${A}/attempts/${ATTEMPTS.manualA.id}/issue`, {}, await admin());
    const auth = await admin();
    const count = async (q: string) => (await list(auth, q)).body.items.length;
    const [first] = await rows();
    expect(await count(`?q=${first.public_id.toLowerCase()}`)).toBe(1);
    expect(await count('?q=LEARN')).toBe(2);
    expect(await count('?q=%25')).toBe(0); // a wildcard is text, not a pattern
    await h.pg.ownerQuery(
      `update credentials set expires_at = now() - interval '1 second' where id = $1`,
      [first.id],
    );
    expect(await count('?status=expired')).toBe(1);
    expect(await count('?status=valid')).toBe(1);
    const page1 = await list(auth, '?limit=1');
    const page2 = await list(auth, `?limit=1&cursor=${page1.body.nextCursor}`);
    expect(page2.body.nextCursor).toBeNull();
    expect(new Set([page1.body.items[0].id, page2.body.items[0].id]).size).toBe(2);
    expect((await list(auth, '?status=nope')).status).toBe(400);
  });

  it('gives owners and admins a link, once the file exists', async () => {
    const c = await issue();
    const path = `${A}/credentials/${c.id}/download`;
    expect((await h.get(path, await learner())).body.code).toBe('file_not_ready');
    await runCertificates();
    for (const auth of [await learner(), await admin()]) {
      const res = await h.get(path, auth);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ url: expect.stringContaining('memory:'), expiresIn: 300 });
      expect(res.headers['cache-control']).toBe('no-store');
    }
    expect((await h.get(path, await h.bearer(USERS.otherLearnerA))).status).toBe(404);
  });

  it('shows job status to its owner and admins only', async () => {
    await issue();
    const [job] = await jobsOf('certificate');
    const get = async (u: typeof USERS.learnerA) =>
      (await h.get(`${A}/jobs/${job.id}`, await h.bearer(u))).status;
    expect(await get(USERS.adminA)).toBe(200);
    expect(await get(USERS.learnerA)).toBe(200);
    expect(await get(USERS.otherLearnerA)).toBe(404);
  });
});

describe('verification', () => {
  it('shows Valid, issuer, and dates without an account, uncached', async () => {
    const c = await issue();
    const res = await verify(c);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      status: 'valid',
      linkVerified: true,
      credentialId: c.public_id,
      holderName: USERS.learnerA.name,
      program: ATTEMPTS.autoA.programTitle,
      issuer: TENANT_A.name,
      issuedAt: c.issued_at.toISOString(),
      expiresAt: c.expires_at?.toISOString(),
    });
    expect(res.headers['cache-control']).toBe('no-store');
    const page = await h.get(`/v/${c.public_id}?sig=${sigOf(c)}`);
    expect(page.headers['content-type']).toContain('text/html');
    expect(page.headers['cache-control']).toBe('no-store');
    expect(page.headers['referrer-policy']).toBe('no-referrer');
    expect(page.headers['content-security-policy']).toContain("default-src 'none'");
    expect(page.body).toContain('Valid');
    expect(page.body).not.toContain('<script');
  });

  it('answers missing, altered, and foreign signatures and unknown IDs identically, revealing nothing', async () => {
    const c = await issue();
    const sig = sigOf(c);
    const unknown = 'CF-2026-AAAA-AAAA-AAAA-AAAA';
    const paths = [
      `${c.public_id}`,
      `${c.public_id}?sig=`,
      `${c.public_id}?sig=${sig.slice(0, -1)}${sig.endsWith('A') ? 'B' : 'A'}`,
      `${c.public_id}?sig=${sig}&sig=${sig}`,
      `${c.public_id}?sig=${signCredential(unknown, 1, h.keys)}`,
      `${unknown}?sig=${signCredential(unknown, 1, h.keys)}`,
      `nonsense?sig=${sig}`,
    ];
    for (const p of paths) {
      const json = await h.get(`${PUBLIC}/verify/${p}`);
      expect(json.status, p).toBe(404);
      expect(json.body, p).toEqual({
        code: 'not_verified',
        message: expect.any(String),
        details: [],
      });
      const page = await h.get(`/v/${p}`);
      expect(page.status, p).toBe(404);
      expect(page.body).toContain('cannot be verified');
      for (const secret of [USERS.learnerA.name, TENANT_A.name, ATTEMPTS.autoA.programTitle]) {
        expect(page.body).not.toContain(secret);
      }
    }
  });

  it('computes expiry live and lets revoked take precedence', async () => {
    const c = await issue();
    await h.pg.ownerQuery(`update credentials set expires_at = now() - interval '1 second'`);
    expect((await row(c.id)).status).toBe('valid');
    expect((await verify(c)).body.status).toBe('expired');
    await h.post(`${A}/credentials/${c.id}/revoke`, { reason: 'x' }, await admin());
    expect((await verify(c)).body.status).toBe('revoked');
  });

  it('keeps old links working after rotation, and rejects retired keys', async () => {
    const c = await issue();
    await rotateKey({ platform: h.platform, keys: h.keys }, 2);
    expect((await verify(c)).body.status).toBe('valid');
    await h.pg.ownerQuery(`update signing_keys set state = 'retired' where version = 1`);
    expect((await verify(c)).status).toBe(404);
  });

  it('masks names when the tenant chooses, and omits erased ones', async () => {
    const c = await issue();
    await h.pg.ownerQuery(`update credentials set holder_name = 'Amina Said'`);
    await h.pg.ownerQuery(`update tenants set branding_json = '{"namePolicy":"masked"}'`);
    expect((await verify(c)).body.holderName).toBe('A••• S•••');
    expect((await h.get(`/v/${c.public_id}?sig=${sigOf(c)}`)).body).not.toContain('Amina');
    await h.pg.ownerQuery(`update credentials set holder_name = null`);
    expect((await verify(c)).body).toMatchObject({ status: 'valid', holderName: null });
  });

  it.each(['suspended', 'archived'])('works while the tenant is %s', async (status) => {
    const c = await issue();
    await h.pg.ownerQuery('update tenants set status = $1', [status]);
    expect((await verify(c)).body.status).toBe('valid');
    expect((await h.get(`/t/${TENANT_A.slug}/v/${c.public_id}?sig=${sigOf(c)}`)).body).toContain(
      'Valid',
    );
  });

  it('escapes stored text', async () => {
    const c = await issue();
    await h.pg.ownerQuery(`update credentials set holder_name = '<script>alert(1)</script>'`);
    const page = await h.get(`/v/${c.public_id}?sig=${sigOf(c)}`);
    expect(page.body).toContain('&lt;script&gt;');
    const typed = await h.get(`/verify?id=${encodeURIComponent('"><script>x</script>')}`);
    expect(typed.body).not.toContain('<script');
  });

  it('logs every result, with a hashed address only', async () => {
    const c = await issue();
    await verify(c);
    await verify(c, 'bad');
    await h.get(`${PUBLIC}/lookup/${c.public_id}`);
    await h.get(`${PUBLIC}/lookup/CF-2026-AAAA-AAAA-AAAA-AAAA`);
    const logs = await h.pg.ownerQuery<{
      result: string;
      ip_hash: string;
      tenant_id: string | null;
    }>('select * from verification_logs order by created_at');
    expect(logs.map((l) => l.result)).toEqual(['valid', 'invalid', 'valid', 'not_found']);
    expect(logs.map((l) => l.tenant_id)).toEqual([TENANT_A.id, TENANT_A.id, TENANT_A.id, null]);
    for (const l of logs) expect(l.ip_hash).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('lookup by typed ID', () => {
  it('is labeled as unverified, in JSON and HTML', async () => {
    const c = await issue();
    const json = await h.get(`${PUBLIC}/lookup/${c.public_id.toLowerCase()}`);
    expect(json.body).toMatchObject({ status: 'valid', linkVerified: false });
    const page = await h.get(`/verify?id=${c.public_id}`);
    expect(page.body).toContain('Looked up by ID');
    expect(page.headers['cache-control']).toBe('no-store');
    expect((await h.get('/verify')).body).toContain('<form');
    expect((await h.get('/verify?id=CF-2026-AAAA-AAAA-AAAA-AAAA')).body).toContain('not found');
  });

  it('has its own, stricter limit that a tenant prefix cannot evade', async () => {
    h.setRateLimit('lookup', 2);
    const id = 'CF-2026-AAAA-AAAA-AAAA-AAAA';
    const paths = [
      `${PUBLIC}/lookup/${id}`,
      `/t/acme${PUBLIC}/lookup/${id}`,
      `/t/globex${PUBLIC}/lookup/${id}`,
    ];
    const statuses = [];
    for (const p of paths) statuses.push((await h.get(p)).status);
    expect(statuses).toEqual([404, 404, 429]);
    const c = await issue();
    expect((await verify(c)).status).toBe(200);
  });

  it('throttles signed verification, as a page for people', async () => {
    const c = await issue();
    h.setRateLimit('verification', 1);
    const get = () => h.get(`/v/${c.public_id}?sig=${sigOf(c)}`, { accept: 'text/html' });
    expect((await get()).status).toBe(200);
    const limited = await get();
    expect(limited.status).toBe(429);
    expect(limited.headers['content-type']).toContain('text/html');
    expect(limited.body).not.toContain('Valid');
  });
});

describe('failure', () => {
  it('never shows Valid when the database is unavailable', async () => {
    const c = await issue();
    const dead = createVerifierDb('postgres://verifier_user:x@127.0.0.1:1/none');
    const working = h.verifier.verify;
    h.verifier.verify = dead.verify;
    try {
      for (const p of [
        `${PUBLIC}/verify/${c.public_id}?sig=${sigOf(c)}`,
        `/v/${c.public_id}?sig=${sigOf(c)}`,
        `${PUBLIC}/lookup/${c.public_id}`,
        `/verify?id=${c.public_id}`,
      ]) {
        const res = await h.get(p);
        expect(res.status, p).toBe(503);
        expect(JSON.stringify(res.body)).not.toMatch(/valid/i);
        expect(res.headers['cache-control']).toBe('no-store');
      }
    } finally {
      h.verifier.verify = working;
      await dead.close();
    }
  });

  it('reports a temporary error when the signing secret is not loaded', async () => {
    const c = await issue();
    const sig = sigOf(c);
    const secret = h.keys.get(1) as string;
    h.keys.delete(1);
    expect((await verify(c, sig)).status).toBe(503);
    h.keys.set(1, secret);
    expect((await verify(c, sig)).status).toBe(200);
  });
});

describe('file check', () => {
  const upload = (c: Row, file: Uint8Array, over: { sig?: string; accept?: string } = {}) =>
    h.upload(`${PUBLIC}/verify/${c.public_id}/file-check?sig=${over.sig ?? sigOf(c)}`, file, {
      accept: over.accept ?? 'application/json',
    });

  it('confirms the issued file and rejects any other', async () => {
    const c = await issue();
    expect((await upload(c, PDF)).body).toMatchObject({ matches: false }); // not rendered yet
    await runCertificates();
    expect((await upload(c, PDF)).body).toMatchObject({ matches: true, status: 'valid' });
    expect((await upload(c, new TextEncoder().encode('%PDF-1.7 fakf'))).body).toMatchObject({
      matches: false,
    });
    const page = await upload(c, PDF, { accept: 'text/html' });
    expect(page.headers['content-type']).toContain('text/html');
    expect(page.body).toContain('matches the issued file');
  });

  it('still reports Revoked for a genuine file', async () => {
    const c = await issue();
    await runCertificates();
    await h.post(`${A}/credentials/${c.id}/revoke`, { reason: 'x' }, await admin());
    expect((await upload(c, PDF)).body).toMatchObject({ matches: true, status: 'revoked' });
  });

  it('needs a valid signature, a file, and at most 25 MB', async () => {
    const c = await issue();
    expect((await upload(c, PDF, { sig: 'bad' })).status).toBe(404);
    expect((await upload(c, new Uint8Array(25 * 1024 * 1024 + 1))).status).toBe(413);
    const none = await h.post(`${PUBLIC}/verify/${c.public_id}/file-check?sig=${sigOf(c)}`, {});
    expect(none.status).toBe(400);
  });
});

describe('revoke', () => {
  const revoke = async (id: string, body: unknown, as = USERS.adminA) =>
    h.post(`${A}/credentials/${id}/revoke`, body, await h.bearer(as));

  it('takes effect immediately, is audited, and notifies once without the reason', async () => {
    const c = await issue();
    expect((await verify(c)).body.status).toBe('valid');
    expect((await revoke(c.id, { reason: 'private-reason' })).status).toBe(200);
    expect((await verify(c)).body.status).toBe('revoked');
    expect(JSON.stringify((await verify(c)).body)).not.toContain('private-reason');
    const audit = await h.pg.ownerQuery(
      `select * from audit_logs where action = 'credential.revoke'`,
    );
    expect(audit).toMatchObject([{ actor_id: USERS.adminA.id, target_id: c.id }]);
    const notify = await jobsOf('notify');
    expect(notify).toMatchObject([{ payload_json: { event: 'credential_revoked' } }]);
    expect(JSON.stringify(notify)).not.toContain('private-reason');
  });

  it('requires a reason and is terminal', async () => {
    const c = await issue();
    for (const body of [{}, { reason: '' }, { reason: '   ' }, { reason: 'x'.repeat(1001) }]) {
      expect((await revoke(c.id, body)).status).toBe(400);
    }
    expect((await revoke(c.id, { reason: 'x' })).status).toBe(200);
    expect((await revoke(c.id, { reason: 'y' })).body.code).toBe('already_revoked');
    expect((await row(c.id)).revoke_reason).toBe('x');
  });

  it('is limited to admins', async () => {
    const c = await issue();
    expect((await revoke(c.id, { reason: 'x' }, USERS.learnerA)).status).toBe(403);
  });

  it('does not let the attempt be issued a second time', async () => {
    const c = await issue();
    await revoke(c.id, { reason: 'x' });
    await expect(auto()).rejects.toMatchObject({ code: 'already_issued' });
  });
});

describe('reissue', () => {
  const reissue = async (id: string, body: unknown = {}) =>
    h.post(`${A}/credentials/${id}/reissue`, body, await admin());

  it('revokes and replaces, keeping dates, using the corrected name, and no extra quota', async () => {
    const c = await issue();
    await setQuota(1);
    const res = await reissue(c.id, { holderName: 'Corrected Name' });
    expect(res.status).toBe(200);
    const next = await row(res.body.credentialId);
    expect(next).toMatchObject({
      holder_name: 'Corrected Name',
      issued_at: c.issued_at,
      expires_at: c.expires_at,
      previous_credential_id: c.id,
      status: 'valid',
      file_key: null,
    });
    expect(next.public_id).not.toBe(c.public_id);
    expect((await verify(c)).body.status).toBe('revoked');
    expect((await verify(next)).body.status).toBe('valid');
    const audit = await h.pg.ownerQuery(
      `select * from audit_logs where action = 'credential.reissue'`,
    );
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit)).not.toContain('Corrected Name');
  });

  it('happens once under concurrency', async () => {
    const c = await issue();
    const results = await Promise.all([reissue(c.id), reissue(c.id), reissue(c.id)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    expect(await rows()).toHaveLength(2);
  });

  it('refuses erased holders', async () => {
    const c = await issue();
    await h.pg.ownerQuery('update credentials set holder_name = null');
    expect((await reissue(c.id)).body.code).toBe('holder_erased');
  });

  it('keeps an expired credential expired', async () => {
    const c = await issue();
    await h.pg.ownerQuery(`update credentials set expires_at = now() - interval '1 day'`);
    const res = await reissue(c.id);
    expect((await verify(await row(res.body.credentialId))).body.status).toBe('expired');
  });

  it('is done by the job for compromised keys, at most once', async () => {
    const c = await issue();
    await h.pg.ownerQuery(`update signing_keys set state = 'retired'`);
    await h.pg.ownerQuery(`insert into signing_keys (version, state) values (2, 'active')`);
    await reconcileCertificates({ db: h.db }, TENANT_A.id);
    await reconcileCertificates({ db: h.db }, TENANT_A.id);
    const [job, ...more] = await jobsOf('reissue');
    expect(more).toEqual([]);
    const ref = { jobId: job.id, tenantId: TENANT_A.id };
    await runJob({ db: h.db }, ref, createReissueProcessor());
    await h.pg.ownerQuery(`update jobs set status = 'queued' where id = $1`, [job.id]);
    await runJob({ db: h.db }, ref, createReissueProcessor());
    expect((await rows()).map((r) => [r.status, r.key_version]).sort()).toEqual([
      ['revoked', 1],
      ['valid', 2],
    ]);
    expect((await row(c.id)).revoke_reason).toContain('key');
  });
});

describe('expiry and reminders', () => {
  const inDays = (n: number) =>
    h.pg.ownerQuery(
      `update credentials set issued_at = now() - interval '300 days',
         expires_at = now() + $1 * interval '1 day' - interval '1 hour' where status <> 'revoked'`,
      [n],
    );
  const sweep = () => expireAndRemind({ db: h.db }, TENANT_A.id);
  const reminders = async () =>
    (await jobsOf('notify')).filter(
      (j) => (j.payload_json as unknown as { event: string }).event === 'credential_expiring',
    ).length;

  it('marks expired credentials', async () => {
    const c = await issue();
    await inDays(0);
    await sweep();
    expect((await row(c.id)).status).toBe('expired');
  });

  it('sends exactly one reminder at 60, 30, and 7 days, however often it runs', async () => {
    await issue();
    for (const [days, total] of [
      [61, 0],
      [60, 1],
      [59, 1],
      [30, 2],
      [20, 2],
      [7, 3],
      [1, 3],
    ] as const) {
      await inDays(days);
      await Promise.all([sweep(), sweep()]);
      expect(await reminders(), `${days} days`).toBe(total);
    }
  });

  it('does not remind again after a reissue, or about revoked credentials', async () => {
    const c = await issue();
    await inDays(30);
    await sweep();
    const next = await h.post(`${A}/credentials/${c.id}/reissue`, {}, await admin());
    await sweep();
    expect(await reminders()).toBe(1);
    await h.post(
      `${A}/credentials/${next.body.credentialId}/revoke`,
      { reason: 'x' },
      await admin(),
    );
    await h.pg.ownerQuery(`update credentials set expires_at = now() + interval '5 days'`);
    await sweep();
    expect(await reminders()).toBe(1);
  });
});

it('delivers through the real queue: issue, render, notify', async () => {
  const { startWorker } = await import('../../../worker/src/worker.js');
  const email = createTestTransport();
  const c = await issue();
  const stop = startWorker({
    db: h.db,
    redisUrl: h.env.REDIS_URL,
    email,
    storage: h.storage,
    renderer: { certificate: async () => PDF },
    keys: h.keys,
    publicUrl: 'https://cf.test',
    log: createLogger('t', 'silent'),
    outboxIntervalMs: 50,
  });
  await vi.waitFor(() => expect(email.sent).toHaveLength(1), { timeout: 20_000 });
  await stop();
  expect(email.sent[0].to).toBe(USERS.learnerA.email);
  expect((await row(c.id)).file_key).not.toBeNull();
});
