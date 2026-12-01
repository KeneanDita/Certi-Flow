import { and, eq, sql, type AnyColumn, type SQL } from 'drizzle-orm';
import { can, notFound, type Action, type Role } from '@certiflow/shared';

export interface Actor {
  userId: string;
  tenantId: string | null;
  role: Role;
}

/**
 * The query-layer half of RBAC, independent of route guards. Returns the predicate that limits a
 * query to what `actor` may see:
 *  - holders of `any` see every row in the tenant (RLS still applies);
 *  - holders of `own` see only rows whose owner column is themselves;
 *  - anyone else matches no row.
 * Always pass the result to `.where()`; combine filters with `extra`.
 */
export function ownedBy(
  actor: Actor,
  owner: AnyColumn,
  permission: { any?: Action; own?: Action },
  extra?: SQL,
): SQL {
  const tenantMember = actor.tenantId !== null;
  let scope: SQL = sql`false`;
  if (tenantMember && permission.any && can(actor.role, permission.any)) scope = sql`true`;
  else if (tenantMember && permission.own && can(actor.role, permission.own)) {
    scope = eq(owner, actor.userId);
  }
  return extra ? (and(scope, extra) as SQL) : scope;
}

/** The single row, or the 404 that cross-tenant, foreign, and missing IDs all share. */
export function oneOrNotFound<T>(rows: T[]): T {
  const [row] = rows;
  if (row === undefined) throw notFound();
  return row;
}
