import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { and, desc, eq, ilike, inArray, isNotNull, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import {
  attempts,
  credentials,
  enrollments,
  oneOrNotFound,
  ownedBy,
  programs,
  users,
  type AppDb,
} from '@certiflow/db';
import { issueForAttempt, jobIdFor, reissue, revoke, TEMPLATE_VERSION } from '@certiflow/domain';
import { SIGNED_LINK_SECONDS, type Storage } from '@certiflow/platform';
import { AppError, can, pageQuerySchema, pageSchema, toPage, type Env } from '@certiflow/shared';
import {
  CREDENTIAL_STATUSES,
  effectiveStatus,
  verifyUrl,
  type SigningKeys,
} from '@certiflow/shared/credentials';
import {
  API,
  APP_DB,
  ENV,
  memberOf,
  SIGNING_KEYS,
  STORAGE,
  type AppRequest,
} from '../../common/context.js';
import { Api } from '../../common/http.module.js';
import { Requires } from '../../common/rbac.guard.js';

const idParams = z.object({ id: z.uuid() });
const listQuery = pageQuerySchema.extend({
  status: z.enum(CREDENTIAL_STATUSES).optional(),
  programId: z.uuid().optional(),
  q: z.string().trim().min(1).max(100).optional(),
});
const credentialItem = z.object({
  id: z.uuid(),
  publicId: z.string(),
  userId: z.uuid(),
  programId: z.uuid(),
  programTitle: z.string(),
  holderName: z.string().nullable(),
  status: z.enum(CREDENTIAL_STATUSES),
  issuedAt: z.date(),
  expiresAt: z.date().nullable(),
  revokedAt: z.date().nullable(),
  revokeReason: z.string().nullable(),
  previousCredentialId: z.uuid().nullable(),
  fileReady: z.boolean(),
  verifyUrl: z.string().nullable(),
});
const attemptsQuery = pageQuerySchema.extend({
  issuance: z.enum(['awaiting_admin', 'held_quota']).optional(),
});
const revokeBody = z.object({ reason: z.string().trim().min(1).max(1_000) });
const reissueBody = z.object({
  holderName: z.string().trim().min(1).max(200).optional(),
  reason: z.string().trim().min(1).max(1_000).optional(),
});

/** `%` and `_` in a search are text. */
const contains = (text: string) => `%${text.replace(/[\\%_]/g, '\\$&')}%`;
const SCOPE = { any: 'credential.view_any', own: 'credential.view_own' } as const;

@Controller(API)
export class CredentialsController {
  constructor(
    @Inject(APP_DB) private readonly db: AppDb,
    @Inject(STORAGE) private readonly storage: Storage,
    @Inject(SIGNING_KEYS) private readonly keys: SigningKeys,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Get('credentials')
  @Requires('credential.view_any', 'credential.view_own')
  @Api({ summary: 'List credentials', query: listQuery, response: pageSchema(credentialItem) })
  async list(@Req() req: AppRequest, @Query() query: z.infer<typeof listQuery>) {
    const { actor, tenantId } = memberOf(req);
    const live = sql`case when ${credentials.status} = 'valid' and ${credentials.expiresAt} <= now()
      then 'expired' else ${credentials.status} end`;
    const filters: (SQL | undefined)[] = [
      eq(credentials.tenantId, tenantId),
      query.status && sql`${live} = ${query.status}`,
      query.programId ? eq(credentials.programId, query.programId) : undefined,
      query.q
        ? or(
            ilike(credentials.holderName, contains(query.q)),
            ilike(credentials.publicId, contains(query.q)),
          )
        : undefined,
      query.cursor &&
        sql`(date_trunc('milliseconds', ${credentials.issuedAt}), ${credentials.id})
          < (${query.cursor.t}::timestamptz, ${query.cursor.id}::uuid)`,
    ];
    const rows = await this.db.withTenant(tenantId, (tx) =>
      tx
        .select({ c: credentials, programTitle: programs.title })
        .from(credentials)
        .innerJoin(programs, eq(programs.id, credentials.programId))
        .where(ownedBy(actor, credentials.userId, SCOPE, and(...filters)))
        .orderBy(
          desc(sql`date_trunc('milliseconds', ${credentials.issuedAt})`),
          desc(credentials.id),
        )
        .limit(query.limit + 1),
    );
    const seesReason = can(actor.role, 'credential.revoke');
    const page = toPage(rows, query.limit, ({ c }) => ({ t: c.issuedAt.toISOString(), id: c.id }));
    return {
      nextCursor: page.nextCursor,
      items: page.items.map(({ c, programTitle }) => ({
        id: c.id,
        publicId: c.publicId,
        userId: c.userId,
        programId: c.programId,
        programTitle,
        holderName: c.holderName,
        status: effectiveStatus(c),
        issuedAt: c.issuedAt,
        expiresAt: c.expiresAt,
        revokedAt: c.revokedAt,
        revokeReason: seesReason ? c.revokeReason : null,
        previousCredentialId: c.previousCredentialId,
        fileReady: c.fileKey !== null,
        verifyUrl: this.keys.has(c.keyVersion)
          ? verifyUrl(this.env.PUBLIC_URL, c.publicId, c.keyVersion, this.keys)
          : null,
      })),
    };
  }

  @Get('credentials/:id/download')
  @Requires('credential.download_any', 'credential.download_own')
  @Header('cache-control', 'no-store')
  @Api({
    summary: 'A link to the PDF that expires in 5 minutes',
    params: idParams,
    response: z.object({ url: z.string(), expiresIn: z.number() }),
  })
  async download(@Req() req: AppRequest, @Param('id') id: string) {
    const { actor, tenantId } = memberOf(req);
    const credential = await this.db.withTenant(tenantId, async (tx) =>
      oneOrNotFound(
        await tx
          .select({ fileKey: credentials.fileKey, publicId: credentials.publicId })
          .from(credentials)
          .where(
            ownedBy(
              actor,
              credentials.userId,
              { any: 'credential.download_any', own: 'credential.download_own' },
              and(eq(credentials.tenantId, tenantId), eq(credentials.id, id)),
            ),
          ),
      ),
    );
    if (!credential.fileKey) {
      throw new AppError(409, 'file_not_ready', 'The certificate is still being prepared.');
    }
    const name = `${credential.publicId}.pdf`;
    const url = await this.storage.signedLink(tenantId, credential.fileKey, name);
    return { url, expiresIn: SIGNED_LINK_SECONDS };
  }

  @Get('attempts')
  @Requires('credential.issue')
  @Api({
    summary: 'Passing results that are waiting to be issued',
    query: attemptsQuery,
    response: pageSchema(
      z.object({
        id: z.uuid(),
        holderName: z.string(),
        programTitle: z.string(),
        score: z.number().nullable(),
        submittedAt: z.date().nullable(),
        issuanceState: z.enum(['awaiting_admin', 'held_quota']),
      }),
    ),
  })
  async waiting(@Req() req: AppRequest, @Query() query: z.infer<typeof attemptsQuery>) {
    const { tenantId } = memberOf(req);
    const states = query.issuance ? [query.issuance] : (['awaiting_admin', 'held_quota'] as const);
    const rows = await this.db.withTenant(tenantId, (tx) =>
      tx
        .select({
          id: attempts.id,
          holderName: users.name,
          programTitle: programs.title,
          score: attempts.score,
          submittedAt: attempts.submittedAt,
          issuanceState: attempts.issuanceState,
        })
        .from(attempts)
        .innerJoin(enrollments, eq(enrollments.id, attempts.enrollmentId))
        .innerJoin(programs, eq(programs.id, enrollments.programId))
        .innerJoin(users, eq(users.id, enrollments.userId))
        .where(
          and(
            eq(attempts.tenantId, tenantId),
            inArray(attempts.issuanceState, [...states]),
            isNotNull(attempts.submittedAt),
            query.cursor &&
              sql`(date_trunc('milliseconds', ${attempts.submittedAt}), ${attempts.id})
                < (${query.cursor.t}::timestamptz, ${query.cursor.id}::uuid)`,
          ),
        )
        .orderBy(desc(sql`date_trunc('milliseconds', ${attempts.submittedAt})`), desc(attempts.id))
        .limit(query.limit + 1),
    );
    return toPage(rows, query.limit, (r) => ({
      t: (r.submittedAt ?? new Date(0)).toISOString(),
      id: r.id,
    }));
  }

  @Post('attempts/:id/issue')
  @HttpCode(200)
  @Requires('credential.issue')
  @Api({
    summary: 'Issue for a passing result. Held if the quota is exhausted',
    params: idParams,
    response: z.object({
      outcome: z.enum(['issued', 'held_quota']),
      credentialId: z.uuid().optional(),
      jobId: z.uuid().optional(),
    }),
  })
  async issue(@Req() req: AppRequest, @Param('id') attemptId: string) {
    const { actor, tenantId, ipHash } = memberOf(req);
    const result = await this.db.withTenant(tenantId, (tx) =>
      issueForAttempt(tx, {
        tenantId,
        attemptId,
        trigger: 'manual',
        actorId: actor.userId,
        ipHash,
      }),
    );
    if (result.outcome !== 'issued') return result;
    const key = `${result.credentialId}:${TEMPLATE_VERSION}`;
    return { ...result, jobId: jobIdFor(tenantId, 'certificate', key) };
  }

  @Post('credentials/:id/revoke')
  @HttpCode(200)
  @Requires('credential.revoke')
  @Api({
    summary: 'Revoke at once, for a reason that stays private to the tenant',
    params: idParams,
    body: revokeBody,
    response: z.object({ status: z.literal('revoked') }),
  })
  async revoke(
    @Req() req: AppRequest,
    @Param('id') credentialId: string,
    @Body() { reason }: z.infer<typeof revokeBody>,
  ) {
    const { actor, tenantId, ipHash } = memberOf(req);
    await this.db.withTenant(tenantId, (tx) =>
      revoke(tx, { tenantId, credentialId, reason, actorId: actor.userId, ipHash }),
    );
    return { status: 'revoked' as const };
  }

  @Post('credentials/:id/reissue')
  @HttpCode(200)
  @Requires('credential.issue')
  @Api({
    summary: 'Replace with a new ID and the original dates, optionally correcting the name',
    params: idParams,
    body: reissueBody,
    response: z.object({ credentialId: z.uuid(), jobId: z.uuid() }),
  })
  async reissue(
    @Req() req: AppRequest,
    @Param('id') credentialId: string,
    @Body() body: z.infer<typeof reissueBody>,
  ) {
    const { actor, tenantId, ipHash } = memberOf(req);
    return this.db.withTenant(tenantId, (tx) =>
      reissue(tx, { ...body, tenantId, credentialId, actorId: actor.userId, ipHash }),
    );
  }
}
