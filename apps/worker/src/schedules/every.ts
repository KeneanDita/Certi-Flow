import type { AppDb } from '@certiflow/db';
import type { Logger } from '@certiflow/platform';

export type Sweep = (deps: { db: AppDb }, tenantId: string) => Promise<unknown>;

/** One tenant's failure must not starve the others. */
export async function forEachTenant(
  db: AppDb,
  log: Logger,
  name: string,
  run: (tenantId: string) => Promise<unknown>,
): Promise<void> {
  for (const tenantId of await db.listTenantIds()) {
    try {
      await run(tenantId);
    } catch (error) {
      log.error({ err: error, tenantId, schedule: name }, 'schedule failed for tenant');
    }
  }
}

/** Repeats until stopped, never overlapping itself. The returned function waits for the last run. */
export function every(
  intervalMs: number,
  log: Logger,
  name: string,
  run: () => Promise<void>,
): () => Promise<void> {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let wake: (() => void) | undefined;
  const loop = (async () => {
    while (!stopped) {
      await run().catch((err: unknown) => log.error({ err, schedule: name }, 'schedule failed'));
      if (stopped) break;
      await new Promise<void>((resolve) => {
        wake = resolve;
        timer = setTimeout(resolve, intervalMs);
      });
    }
  })();
  return async () => {
    stopped = true;
    clearTimeout(timer);
    wake?.();
    await loop;
  };
}
