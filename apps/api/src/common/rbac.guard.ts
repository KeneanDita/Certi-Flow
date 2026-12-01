import {
  Inject,
  Injectable,
  SetMetadata,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { can, forbidden, unauthenticated, type Action } from '@certiflow/shared';
import { AuthService } from '../modules/auth/auth.service.js';
import type { AppRequest } from './context.js';

export const ACCESS = 'certiflow:access';
export type Access = { anyOf: Action[] } | { publicBecause: string };

/** The route needs a signed-in user who holds at least one of these. Scope the query accordingly. */
export const Requires = (...anyOf: [Action, ...Action[]]) =>
  SetMetadata(ACCESS, { anyOf } satisfies Access);
/** The route needs no account. The reason is mandatory so that it is reviewed. */
export const Public = (because: string) =>
  SetMetadata(ACCESS, { publicBecause: because } satisfies Access);

/** Denies every route that declares neither @Requires nor @Public on its handler. */
@Injectable()
export class RbacGuard implements CanActivate {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const access = Reflect.getMetadata(ACCESS, context.getHandler()) as Access | undefined;
    if (!access) throw forbidden();
    if ('publicBecause' in access) return true;

    const req = context.switchToHttp().getRequest<AppRequest>();
    const [scheme, token] = (req.headers.authorization ?? '').split(' ');
    if (scheme?.toLowerCase() !== 'bearer' || !token) throw unauthenticated();
    const actor = await this.auth.authenticate(token, req.ctx.tenant);
    if (!actor) throw unauthenticated();
    if (!access.anyOf.some((action) => can(actor.role, action))) throw forbidden();
    req.ctx.actor = actor;
    return true;
  }
}
