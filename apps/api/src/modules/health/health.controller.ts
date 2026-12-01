import { Controller, Get, Inject } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { z } from 'zod';
import type { AppDb } from '@certiflow/db';
import { AppError } from '@certiflow/shared';
import { APP_DB, REDIS } from '../../common/context.js';
import { Api } from '../../common/http.module.js';
import { Public } from '../../common/rbac.guard.js';

@Controller('health')
export class HealthController {
  constructor(
    @Inject(APP_DB) private readonly db: AppDb,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  @Get()
  @Public('Load balancers need it; it reveals no data')
  @Api({ summary: 'Readiness', response: z.object({ status: z.literal('ok') }) })
  async get() {
    try {
      await Promise.all([this.db.ping(), this.redis.ping()]);
    } catch {
      throw new AppError(503, 'unavailable', 'A dependency is unavailable.');
    }
    return { status: 'ok' as const };
  }
}
