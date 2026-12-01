import { and, eq, isNotNull, ne } from 'drizzle-orm';
import {
  credentials,
  signingKeys,
  type AppDb,
  type PlatformDb,
  type PlatformTx,
  type TenantTx,
} from '@certiflow/db';
import type { SigningKeys } from '@certiflow/shared/credentials';
import { writeAudit } from './audit.js';
import { enqueueJob } from './outbox.js';

const audit = (tx: PlatformTx, action: 'key.rotate' | 'key.retire', version: number) =>
  writeAudit(tx, { tenantId: null, action, targetType: 'signing_key', targetId: String(version) });

/** The partial unique index on the active state rejects a concurrent rotation. */
async function activate(tx: PlatformTx, keys: SigningKeys, version: number) {
  if (!keys.has(version)) throw new Error(`Add version ${version} to SIGNING_KEYS first`);
  await tx.insert(signingKeys).values({ version, state: 'active' });
  await audit(tx, 'key.rotate', version);
}

/** Routine rotation: the old key signs nothing new, but still verifies (R7). */
export async function rotateKey(
  { platform, keys }: { platform: PlatformDb; keys: SigningKeys },
  version: number,
): Promise<void> {
  await platform.transaction(async (tx) => {
    await tx
      .update(signingKeys)
      .set({ state: 'verify_only' })
      .where(eq(signingKeys.state, 'active'));
    await activate(tx, keys, version);
  });
}

/**
 * Queues a reissue for each credential signed with a retired key. Repeats add nothing, so both the
 * command and the worker's reconciliation sweep call this, and an interruption loses no work.
 */
export async function queueCompromisedReissues(tx: TenantTx, tenantId: string): Promise<number> {
  const affected = await tx
    .select({ id: credentials.id })
    .from(credentials)
    .innerJoin(signingKeys, eq(signingKeys.version, credentials.keyVersion))
    .where(
      and(
        eq(credentials.tenantId, tenantId),
        eq(signingKeys.state, 'retired'),
        ne(credentials.status, 'revoked'),
        isNotNull(credentials.holderName), // erased holders cannot be reissued (R21)
      ),
    );
  for (const { id } of affected) {
    await enqueueJob(tx, { tenantId, type: 'reissue', key: id, payload: { credentialId: id } });
  }
  return affected.length;
}

/** A leaked secret: the key stops verifying at once, and its credentials are reissued. */
export async function compromiseKey(
  { db, platform, keys }: { db: AppDb; platform: PlatformDb; keys: SigningKeys },
  version: number,
  replacement?: number,
): Promise<void> {
  await platform.transaction(async (tx) => {
    const [key] = await tx
      .select()
      .from(signingKeys)
      .where(eq(signingKeys.version, version))
      .for('update');
    if (!key) throw new Error(`Unknown key version ${version}`);
    if (key.state === 'retired') return; // resuming after an interruption
    if (key.state === 'active' && replacement === undefined) {
      throw new Error('This key is active. Name a replacement version.');
    }
    await tx.update(signingKeys).set({ state: 'retired' }).where(eq(signingKeys.version, version));
    await audit(tx, 'key.retire', version);
    if (key.state === 'active' && replacement !== undefined) await activate(tx, keys, replacement);
  });
  for (const tenantId of await db.listTenantIds()) {
    await db.withTenant(tenantId, (tx) => queueCompromisedReissues(tx, tenantId));
  }
}
