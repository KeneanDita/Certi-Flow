import 'reflect-metadata';
import { Global, Module, type Type } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import type { NextFunction, Request, Response } from 'express';
import {
  APP_DB,
  ENV,
  LOGGER,
  PLATFORM_DB,
  REDIS,
  SIGNING_KEYS,
  STORAGE,
  VERIFIER_DB,
  type AppRequest,
  type Deps,
} from './common/context.js';
import { HttpModule, sendError, toAppError } from './common/http.module.js';
import { publicHeaders } from './common/public-paths.js';
import { tenantMiddleware } from './common/tenant.middleware.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { CredentialsController } from './modules/credentials/credentials.controller.js';
import { JobsController } from './modules/jobs/jobs.controller.js';
import { VerifyController } from './modules/verify/verify.controller.js';
import { VerifyService } from './modules/verify/verify.service.js';
import { HealthController } from './modules/health/health.controller.js';

/** `extraControllers` exists so tests can exercise guards on routes of their own. */
export async function createApp(
  deps: Deps,
  extraControllers: Type[] = [],
): Promise<NestExpressApplication> {
  const providers = [
    { provide: ENV, useValue: deps.env },
    { provide: APP_DB, useValue: deps.db },
    { provide: PLATFORM_DB, useValue: deps.platform },
    { provide: REDIS, useValue: deps.redis },
    { provide: LOGGER, useValue: deps.log },
    { provide: VERIFIER_DB, useValue: deps.verifier },
    { provide: STORAGE, useValue: deps.storage },
    { provide: SIGNING_KEYS, useValue: deps.keys },
  ];

  @Global()
  @Module({ providers, exports: providers })
  class DepsModule {}

  @Module({
    imports: [DepsModule, HttpModule, AuthModule],
    controllers: [
      HealthController,
      CredentialsController,
      JobsController,
      VerifyController,
      ...extraControllers,
    ],
    providers: [VerifyService],
  })
  class AppModule {}

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: false,
    abortOnError: false,
    bodyParser: false,
  });
  app.disable('x-powered-by');
  app.set('trust proxy', deps.env.TRUST_PROXY_HOPS);
  app.use((req: Request, res: Response, next: NextFunction) => {
    const started = performance.now();
    res.on('finish', () => {
      // The route template, not the URL: URLs carry IDs and signatures.
      const route = (req.route as { path?: string } | undefined)?.path ?? 'unmatched';
      const ms = Math.round(performance.now() - started);
      deps.log.info({ method: req.method, route, status: res.statusCode, ms }, 'request');
    });
    next();
  });
  app.use(tenantMiddleware(deps));
  app.use(publicHeaders);
  app.use(cookieParser());
  app.useBodyParser('json', { limit: '1mb' });
  // Errors from the middleware above never reach Nest's filter.
  app.use((error: unknown, req: Request, res: Response, next: NextFunction) => {
    const known = toAppError(error);
    if (!known) return next(error);
    sendError(req as AppRequest, res, known);
  });
  await app.init();
  return app;
}
