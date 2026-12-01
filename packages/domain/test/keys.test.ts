import { parseSigningKeys, signCredential, verifySignature } from '@certiflow/shared/credentials';
import { createAppDb, createPlatformDb, type AppDb, type PlatformDb } from '@certiflow/db';
import { startPostgres, type TestPostgres } from '@certiflow/db/testing';
import {
  ATTEMPTS,
  resetCredentials,
  seedFixtures,
  TENANT_A,
  TENANT_B,
} from '@certiflow/db/seed/fixtures';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  compromiseKey,
  issueForAttempt,
  queueCompromisedReissues,
  reissue,
  rotateKey,
} from '../src/index.js';

let pg: TestPostgres;
let db: AppDb;
let platform: PlatformDb;
const keys = parseSigningKeys(`1:${'a'.repeat(40)},2:${'b'.repeat(40)},3:${'c'.repeat(40)}`);

beforeAll(async () => {
  pg = await startPostgres();
  db = createAppDb(pg.appUrl);
  platform = createPlatformDb(pg.platformUrl);
});
beforeEach(async () => {
  await resetCredentials(pg.ownerUrl);
  await pg.ownerQuery('delete from jobs');
  await pg.ownerQuery('delete from signing_keys');
  await seedFixtures(pg.ownerUrl);
});
afterAll(async () => {
  await db?.close();
  await platform?.close();
  await pg?.stop();
});

const deps = () => ({ db, platform, keys });
const states = () =>
  pg.ownerQuery<{ version: number; state: string }>(
    'select version, state from signing_keys order by version',
  );
const issue = async (tenantId = TENANT_A.id, attemptId = ATTEMPTS.autoA.id) => {
  const result = await db.withTenant(tenantId, (tx) =>
    issueForAttempt(tx, { tenantId, attemptId, trigger: 'auto' }),
  );
  if (result.outcome !== 'issued') throw new Error(result.outcome);
  return result.credentialId;
};
const credential = async (id: string) =>
  (
    await pg.ownerQuery<{ public_id: string; key_version: number; status: string }>(
      'select * from credentials where id = $1',
      [id],
    )
  )[0];
const reissueJobs = () =>
  pg.ownerQuery<{ tenant_id: string; payload_json: { credentialId: string } }>(
    `select tenant_id, payload_json from jobs where type = 'reissue' order by tenant_id`,
  );

describe('rotation', () => {
  it('keeps issued credentials verifiable and signs new ones with the new key', async () => {
    const old = await credential(await issue());
    const sig = signCredential(old.public_id, old.key_version, keys);
    await rotateKey(deps(), 2);
    expect(await states()).toEqual([
      { version: 1, state: 'verify_only' },
      { version: 2, state: 'active' },
    ]);
    const record = { publicId: old.public_id, keyVersion: 1, keyState: 'verify_only' as const };
    expect(verifySignature(record, sig, keys)).toBe(true);
    expect(await credential(await issue(TENANT_B.id, ATTEMPTS.autoB.id))).toMatchObject({
      key_version: 2,
    });
    expect(await reissueJobs()).toEqual([]);
  });

  it.each([1, 9, 0])(
    'refuses version %s, which is used, has no secret, or is invalid',
    async (v) => {
      await expect(rotateKey(deps(), v)).rejects.toThrow();
      expect(await states()).toEqual([{ version: 1, state: 'active' }]);
    },
  );

  it('leaves exactly one active key when rotated concurrently', async () => {
    await Promise.allSettled([rotateKey(deps(), 2), rotateKey(deps(), 3)]);
    expect((await states()).filter((s) => s.state === 'active')).toHaveLength(1);
  });

  it('is audited', async () => {
    await rotateKey(deps(), 2);
    const rows = await pg.ownerQuery(`select 1 from audit_logs where action = 'key.rotate'`);
    expect(rows.length).toBeGreaterThan(0);
  });
});

describe('compromise', () => {
  it('retires the key, activates a replacement, and queues every affected credential once', async () => {
    const a = await issue();
    const b = await issue(TENANT_B.id, ATTEMPTS.autoB.id);
    await compromiseKey(deps(), 1, 2);
    expect(await states()).toEqual([
      { version: 1, state: 'retired' },
      { version: 2, state: 'active' },
    ]);
    await compromiseKey(deps(), 1, 2); // safe to repeat after an interruption
    expect((await reissueJobs()).map((j) => j.payload_json.credentialId)).toEqual([a, b]);
  });

  it('does not need a replacement for a key that is no longer active', async () => {
    await rotateKey(deps(), 2);
    await compromiseKey(deps(), 1);
    expect(await states()).toEqual([
      { version: 1, state: 'retired' },
      { version: 2, state: 'active' },
    ]);
  });

  it('refuses to retire the active key without a replacement, or an unknown key', async () => {
    await expect(compromiseKey(deps(), 1)).rejects.toThrow(/replacement/i);
    await expect(compromiseKey(deps(), 7, 2)).rejects.toThrow();
    expect(await states()).toEqual([{ version: 1, state: 'active' }]);
  });

  it('reissues under the new key', async () => {
    const id = await issue();
    await compromiseKey(deps(), 1, 2);
    const next = await db.withTenant(TENANT_A.id, (tx) =>
      reissue(tx, { tenantId: TENANT_A.id, credentialId: id }),
    );
    expect(await credential(next.credentialId)).toMatchObject({ key_version: 2, status: 'valid' });
    expect(await credential(id)).toMatchObject({ status: 'revoked' });
  });

  it('recovers credentials missed by an interrupted command, and skips revoked and erased ones', async () => {
    const id = await issue();
    await pg.ownerQuery(`update signing_keys set state = 'retired'`);
    const queue = () =>
      db.withTenant(TENANT_A.id, (tx) => queueCompromisedReissues(tx, TENANT_A.id));
    expect(await queue()).toBe(1);
    await pg.ownerQuery('delete from jobs');
    await pg.ownerQuery('update credentials set holder_name = null where id = $1', [id]);
    expect(await queue()).toBe(0);
    await pg.ownerQuery(
      `update credentials set holder_name = 'x', status = 'revoked', revoked_at = now()`,
    );
    expect(await queue()).toBe(0);
  });
});
