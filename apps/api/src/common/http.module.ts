import {
  applyDecorators,
  Catch,
  Controller,
  Get,
  HttpException,
  Inject,
  Injectable,
  Module,
  SetMetadata,
  type ArgumentsHost,
  type CallHandler,
  type ExceptionFilter,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import { APP_FILTER, APP_INTERCEPTOR, DiscoveryModule, DiscoveryService } from '@nestjs/core';
import { from, lastValueFrom, type Observable } from 'rxjs';
import { z } from 'zod';
import { measured, type Logger } from '@certiflow/platform';
import { AppError, errorSchema, notFound } from '@certiflow/shared';
import type { Response } from 'express';
import { API, LOGGER, type AppRequest } from './context.js';
import { problemPage } from '../modules/verify/verify.view.js';
import { isPublicPath } from './public-paths.js';
import { ACCESS, Public, type Access } from './rbac.guard.js';

export interface ApiSpec {
  summary: string;
  status?: number;
  params?: z.ZodObject;
  query?: z.ZodObject;
  body?: z.ZodType;
  response?: z.ZodType;
}
const API_SPEC = 'certiflow:api';

/** Declares a route's schemas. They validate requests and generate the OpenAPI document. */
export const Api = (spec: ApiSpec) => applyDecorators(SetMetadata(API_SPEC, spec));

/** Replaces input with its validated form. Anything without a schema is discarded, not passed on. */
@Injectable()
export class ValidationInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const spec = Reflect.getMetadata(API_SPEC, context.getHandler()) as ApiSpec | undefined;
    const req = context.switchToHttp().getRequest<AppRequest>();
    const issues: unknown[] = [];
    const check = (where: string, schema: z.ZodType | undefined, value: unknown) => {
      if (!schema) return undefined;
      const result = schema.safeParse(value);
      if (result.success) return result.data;
      // Messages only: never echo the rejected value.
      issues.push(
        ...result.error.issues.map((i) => ({
          path: [where, ...i.path].join('.'),
          message: i.message,
        })),
      );
      return undefined;
    };
    const params = check('params', spec?.params, req.params) ?? {};
    const query = check('query', spec?.query, req.query) ?? {};
    const body = check('body', spec?.body, req.body ?? {});
    if (issues.length > 0) {
      throw new AppError(400, 'validation_failed', 'Some fields are invalid.', issues);
    }
    // Express 5 exposes query as a getter, so assignment would be ignored.
    for (const [key, value] of Object.entries({ params, query, body })) {
      Object.defineProperty(req, key, { value, writable: true, configurable: true });
    }
    return next.handle();
  }
}

@Injectable()
export class TelemetryInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest<AppRequest>();
    const name = `${req.method} ${String((req.route as { path?: string } | undefined)?.path)}`;
    return from(
      measured('http.server', name, {}, () =>
        lastValueFrom(next.handle(), { defaultValue: undefined }),
      ),
    );
  }
}

export function toAppError(error: unknown): AppError | null {
  if (error instanceof AppError) return error;
  const status =
    error instanceof HttpException
      ? error.getStatus()
      : (error as { status?: unknown } | null)?.status;
  if (status === 404) return notFound();
  if (status === 413) return new AppError(413, 'too_large', 'The request is too large.');
  if (typeof status === 'number' && status >= 400 && status < 500) {
    return new AppError(status, 'bad_request', 'The request could not be read.');
  }
  return null;
}

/** JSON, except on pages people open, which get a page. */
export function sendError(req: AppRequest, res: Response, error: AppError) {
  res.status(error.status).set(error.headers);
  const isPage = isPublicPath(req.path) && !req.path.startsWith(`/${API}`);
  const preferred = isPage ? ['html', 'json'] : ['json', 'html'];
  if (isPublicPath(req.path) && req.accepts(preferred) === 'html') {
    res.type('html').send(problemPage(error));
  } else {
    res.json(error.toBody());
  }
}

/** Sends {code, message, details}. Unexpected errors are logged and never described to the caller. */
@Catch()
export class ErrorFilter implements ExceptionFilter {
  constructor(@Inject(LOGGER) private readonly log: Logger) {}

  catch(error: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    let known = toAppError(error);
    if (!known) {
      this.log.error({ err: error }, 'unexpected error');
      known = new AppError(500, 'internal_error', 'Something went wrong.');
    }
    if (res.headersSent) return void res.end();
    sendError(host.switchToHttp().getRequest<AppRequest>(), res, known);
  }
}

export interface RouteInfo {
  method: string;
  /** Express form, such as /api/v1/credentials/:id. */
  path: string;
  access: Access | undefined;
  spec: ApiSpec | undefined;
}

const METHODS = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'];
const pathsOf = (target: object): string[] => {
  const path = Reflect.getMetadata('path', target) as string | string[] | undefined;
  return path === undefined ? [] : [path].flat();
};

/** Every route Nest registers, with its declarations. */
export function listRoutes(discovery: DiscoveryService): RouteInfo[] {
  const routes: RouteInfo[] = [];
  for (const { metatype } of discovery.getControllers()) {
    if (!metatype) continue;
    const prototype = metatype.prototype as Record<string, unknown>;
    for (const name of Object.getOwnPropertyNames(prototype)) {
      const handler = prototype[name];
      if (typeof handler !== 'function' || name === 'constructor') continue;
      const method = Reflect.getMetadata('method', handler) as number | undefined;
      if (method === undefined) continue;
      for (const base of pathsOf(metatype)) {
        for (const path of pathsOf(handler)) {
          routes.push({
            method: METHODS[method] ?? `UNSUPPORTED_${method}`,
            path: `/${[base, path]
              .map((p) => p.replace(/^\/|\/$/g, ''))
              .filter(Boolean)
              .join('/')}`,
            access: Reflect.getMetadata(ACCESS, handler) as Access | undefined,
            spec: Reflect.getMetadata(API_SPEC, handler) as ApiSpec | undefined,
          });
        }
      }
    }
  }
  return routes;
}

export function buildOpenApi(routes: RouteInfo[]) {
  const json = (schema: z.ZodType, io: 'input' | 'output') => ({
    content: {
      'application/json': { schema: z.toJSONSchema(schema, { io, unrepresentable: 'any' }) },
    },
  });
  const error = { description: 'Error', ...json(errorSchema, 'output') };
  const paths: Record<string, Record<string, unknown>> = {};
  for (const { method, path, access, spec } of routes) {
    if (!spec) throw new Error(`${method} ${path} has no @Api declaration`);
    if (path.includes(':') && !spec.params)
      throw new Error(`${method} ${path} has no params schema`);
    const parameters = (['params', 'query'] as const).flatMap((where) =>
      Object.entries(spec[where]?.shape ?? {}).map(([name, schema]) => ({
        name,
        in: where === 'params' ? 'path' : 'query',
        required: where === 'params' || !(schema as z.ZodType).safeParse(undefined).success,
        schema: z.toJSONSchema(schema as z.ZodType, { io: 'input', unrepresentable: 'any' }),
      })),
    );
    (paths[path.replace(/:(\w+)/g, '{$1}')] ??= {})[method.toLowerCase()] = {
      summary: spec.summary,
      ...(parameters.length > 0 && { parameters }),
      ...(spec.body && { requestBody: { required: true, ...json(spec.body, 'input') } }),
      ...(access && 'anyOf' in access && { security: [{ bearer: [] }] }),
      responses: {
        [spec.status ?? 200]: {
          description: 'Success',
          ...(spec.response && json(spec.response, 'output')),
        },
        default: error,
      },
    };
  }
  return {
    openapi: '3.1.0',
    info: { title: 'CertiFlow API', version: '1.0.0' },
    components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } } },
    paths,
  };
}

@Controller(API)
export class OpenApiController {
  private document: object | undefined;
  constructor(@Inject(DiscoveryService) private readonly discovery: DiscoveryService) {}

  @Get('openapi.json')
  @Public('The API description contains no tenant data')
  @Api({ summary: 'OpenAPI document' })
  get() {
    return (this.document ??= buildOpenApi(listRoutes(this.discovery)));
  }
}

@Module({
  imports: [DiscoveryModule],
  controllers: [OpenApiController],
  providers: [
    { provide: APP_FILTER, useClass: ErrorFilter },
    { provide: APP_INTERCEPTOR, useClass: TelemetryInterceptor },
    { provide: APP_INTERCEPTOR, useClass: ValidationInterceptor },
  ],
})
export class HttpModule {}
