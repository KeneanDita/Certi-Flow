import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import pg from 'pg';

const directory = new URL('../migrations/', import.meta.url);

export interface RoleUrls {
  app: string;
  platform: string;
  verifier: string;
}

/** Applies pending migrations in order, each in its own transaction, then sets role passwords. */
export async function migrate(ownerUrl: string, roles: RoleUrls): Promise<string[]> {
  const client = new pg.Client({ connectionString: ownerUrl });
  await client.connect();
  const applied: string[] = [];
  try {
    await client.query('select pg_advisory_lock(727001)'); // one migrator at a time
    await client.query(
      `create table if not exists schema_migrations (
         name text primary key, checksum text not null, applied_at timestamptz default now())`,
    );
    const done = new Map<string, string>(
      (await client.query('select name, checksum from schema_migrations')).rows.map((r) => [
        r.name,
        r.checksum,
      ]),
    );
    const files = (await readdir(directory)).filter((f) => f.endsWith('.sql')).sort();
    for (const name of files) {
      const body = await readFile(new URL(name, directory), 'utf8');
      const checksum = createHash('sha256').update(body).digest('hex');
      const previous = done.get(name);
      if (previous && previous !== checksum) {
        throw new Error(`${name} changed after it was applied. Add a new migration instead.`);
      }
      if (previous) continue;
      try {
        await client.query('begin');
        await client.query(body);
        await client.query('insert into schema_migrations (name, checksum) values ($1, $2)', [
          name,
          checksum,
        ]);
        await client.query('commit');
      } catch (error) {
        await client.query('rollback');
        throw new Error(`Migration ${name} failed`, { cause: error });
      }
      applied.push(name);
    }
    for (const [url, expected] of [
      [roles.app, 'app_user'],
      [roles.platform, 'platform_user'],
      [roles.verifier, 'verifier_user'],
    ] as const) {
      const { username, password } = new URL(url);
      if (username !== expected) throw new Error(`Expected a ${expected} URL, got ${username}`);
      const literal = client.escapeLiteral(decodeURIComponent(password));
      await client.query(`alter role ${expected} password ${literal}`);
    }
  } finally {
    await client.end();
  }
  return applied;
}
