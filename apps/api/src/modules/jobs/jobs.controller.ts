import { Controller, Get, Inject, Param, Req } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { credentials, jobs, oneOrNotFound, ownedBy, type AppDb } from '@certiflow/db';
import { can } from '@certiflow/shared';
import { API, APP_DB, memberOf, type AppRequest } from '../../common/context.js';
import { Api } from '../../common/http.module.js';
import { Requires } from '../../common/rbac.guard.js';

@Controller(`${API}/jobs`)
export class JobsController {
  constructor(@Inject(APP_DB) private readonly db: AppDb) {}

  /** Admins see any job in the tenant; learners only those for a credential of their own. */
  @Get(':id')
  @Requires('credential.view_any', 'credential.view_own')
  @Api({
    summary: 'Background job status',
    params: z.object({ id: z.uuid() }),
    response: z.object({
      id: z.uuid(),
      type: z.string(),
      status: z.enum(['queued', 'running', 'completed', 'failed']),
      attempts: z.number(),
      error: z.string().nullable(),
      createdAt: z.date(),
      finishedAt: z.date().nullable(),
    }),
  })
  async get(@Req() req: AppRequest, @Param('id') id: string) {
    const { actor, tenantId } = memberOf(req);
    return this.db.withTenant(tenantId, async (tx) => {
      const { job } = oneOrNotFound(
        await tx
          .select({ job: jobs })
          .from(jobs)
          .leftJoin(
            credentials,
            sql`${credentials.id}::text = ${jobs.payloadJson} ->> 'credentialId'`,
          )
          .where(
            and(
              eq(jobs.tenantId, tenantId),
              ownedBy(
                actor,
                credentials.userId,
                { any: 'credential.view_any', own: 'credential.view_own' },
                eq(jobs.id, id),
              ),
            ),
          ),
      );
      const { type, status, attempts, createdAt, finishedAt } = job;
      const error = can(actor.role, 'credential.view_any') ? job.error : null;
      return { id, type, status, attempts, error, createdAt, finishedAt };
    });
  }
}
