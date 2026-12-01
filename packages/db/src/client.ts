import { sql, type ExtractTablesWithRelations } from 'drizzle-orm';
import { drizzle, type NodePgQueryResultHKT } from 'drizzle-orm/node-postgres';
import type { PgTransaction } from 'drizzle-orm/pg-core';
import pg from 'pg';
import * as credentialTables from './schema/credentials.js';
import * as foundation from './schema/foundation.js';

const schema = { ...foundation, ...credentialTables };

type Schema = typeof schema;
type Tx = PgTransaction<NodePgQueryResultHKT, Schema, ExtractTablesWithRelations<Schema>>;

declare const tenantBrand: unique symbol;
declare const platformBrand: unique symbol;
/** A transaction whose tenant context is set. Only withTenant() produces one. */
export type TenantTx = Tx & { readonly [tenantBrand]: true };
/** A platform_user transaction: null-tenant rows and platform tables only. */
export type PlatformTx = Tx & { readonly [platformBrand]: true };

export interface TenantRef {
  id: string;
  slug: string;
  name: string;
  status: 'pending' | 'active' | 'suspended' | 'archived';
}
export interface PoolOptions {
  max?: number;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function connect(url: string, options: PoolOptions) {
  const pool = new pg.Pool({ connectionString: url, max: options.max ?? 10 });
  // Without a listener, an idle connection dropped by the server would crash the process.
  pool.on('error', () => {});
  return { pool, db: drizzle(pool, { schema }) };
}

export function createAppDb(url: string, options: PoolOptions = {}) {
  const { pool, db } = connect(url, options);
  return {
    /** Runs `fn` in a transaction that can see and change only this tenant's rows. */
    async withTenant<T>(tenantId: string, fn: (tx: TenantTx) => Promise<T>): Promise<T> {
      if (!UUID.test(tenantId)) throw new Error('Invalid tenant ID');
      return db.transaction(async (tx) => {
        // `true` is SET LOCAL: the value dies with the transaction, never with the connection.
        await tx.execute(sql`select set_config('app.tenant_id', ${tenantId}, true)`);
        return fn(tx as unknown as TenantTx);
      });
    },
    /** For tests of the fail-closed behavior. RLS returns no tenant rows here. */
    async unsafeWithoutTenant<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
      return db.transaction(fn);
    },
    async resolveTenant(slug: string): Promise<TenantRef | null> {
      const result = await db.execute(sql`select * from resolve_tenant(${slug})`);
      return (result.rows[0] as unknown as TenantRef | undefined) ?? null;
    },
    async listTenantIds(): Promise<string[]> {
      const result = await db.execute(sql`select list_tenant_ids() as id`);
      return result.rows.map((row) => row.id as string);
    },
    ping: async () => void (await db.execute(sql`select 1`)),
    close: () => pool.end(),
  };
}
export type AppDb = ReturnType<typeof createAppDb>;

export function createPlatformDb(url: string, options: PoolOptions = {}) {
  const { pool, db } = connect(url, options);
  return {
    async transaction<T>(fn: (tx: PlatformTx) => Promise<T>): Promise<T> {
      return db.transaction((tx) => fn(tx as unknown as PlatformTx));
    },
    close: () => pool.end(),
  };
}
export type PlatformDb = ReturnType<typeof createPlatformDb>;

export type Verification =
  | { status: 'invalid' | 'not_found' }
  | {
      status: 'valid' | 'expired' | 'revoked';
      publicId: string;
      holderName: string | null;
      program: string;
      issuer: string;
      issuedAt: string;
      expiresAt: string | null;
      /** Null unless a file hash was given. */
      fileMatches: boolean | null;
    };
export interface VerifyInput {
  publicId: string;
  knownVersions: number[];
  matchingVersions: number[];
  unsigned: boolean;
  fileHash?: string;
  ipHash: string;
  userAgent: string;
}

/** verifier_user can call one function and read nothing else. Slow answers become errors. */
export function createVerifierDb(url: string, options: PoolOptions = {}) {
  const pool = new pg.Pool({
    connectionString: url,
    max: options.max ?? 10,
    connectionTimeoutMillis: 2_000,
    statement_timeout: 2_000,
    query_timeout: 2_500,
  });
  pool.on('error', () => {});
  return {
    async verify(input: VerifyInput): Promise<Verification> {
      const { rows } = await pool.query<{ r: Verification }>(
        'select verify_credential($1, $2, $3, $4, $5, $6, $7) as r',
        [
          input.publicId,
          input.knownVersions,
          input.matchingVersions,
          input.unsigned,
          input.fileHash ?? null,
          input.ipHash,
          input.userAgent,
        ],
      );
      const result = rows[0]?.r;
      if (!result) throw new Error('No verification result');
      return result;
    },
    close: () => pool.end(),
  };
}
export type VerifierDb = ReturnType<typeof createVerifierDb>;
