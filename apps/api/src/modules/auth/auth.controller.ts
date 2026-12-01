import { Body, Controller, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import type { CookieOptions, Response } from 'express';
import { z } from 'zod';
import { ROLES, type Env } from '@certiflow/shared';
import { API, ENV, type AppRequest } from '../../common/context.js';
import { Api } from '../../common/http.module.js';
import { RateLimit } from '../../common/rate-limit.guard.js';
import { Public } from '../../common/rbac.guard.js';
import { ACCESS_SECONDS, AuthService, type SignedIn } from './auth.service.js';

const REFRESH_COOKIE = 'cf_refresh';
const CSRF_COOKIE = 'cf_csrf';

const loginBody = z.object({ email: z.email().max(254), password: z.string().min(1).max(200) });
const signedInResponse = z.object({
  accessToken: z.string(),
  expiresIn: z.number(),
  csrfToken: z.string(),
  user: z.object({
    id: z.uuid(),
    name: z.string(),
    email: z.string(),
    role: z.enum(ROLES),
    tenantId: z.uuid().nullable(),
  }),
});

@Controller(`${API}/auth`)
export class AuthController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Post('login')
  @HttpCode(200)
  @Public('Signing in is how an account is established')
  @RateLimit('auth')
  @Api({ summary: 'Sign in', body: loginBody, response: signedInResponse })
  async login(
    @Req() req: AppRequest,
    @Body() body: z.infer<typeof loginBody>,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.respond(req, res, await this.auth.login(req.ctx, body, this.device(req)));
  }

  @Post('refresh')
  @HttpCode(200)
  @Public('Authenticated by the refresh cookie and CSRF token')
  @RateLimit('auth')
  @Api({ summary: 'Rotate the refresh token', response: signedInResponse })
  async refresh(@Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    const result = await this.auth.refresh(
      req.ctx,
      this.refreshCookie(req),
      req.get('x-csrf-token'),
      this.device(req),
    );
    return this.respond(req, res, result);
  }

  @Post('logout')
  @HttpCode(204)
  @Public('Authenticated by the refresh cookie and CSRF token')
  @RateLimit('auth')
  @Api({ summary: 'Sign out', status: 204 })
  async logout(@Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(req.ctx, this.refreshCookie(req), req.get('x-csrf-token'));
    res.clearCookie(REFRESH_COOKIE, this.refreshOptions(req));
    res.clearCookie(CSRF_COOKIE, this.csrfOptions(req));
  }

  private device = (req: AppRequest) => req.get('user-agent') ?? '';
  private refreshCookie = (req: AppRequest) =>
    (req.cookies as Record<string, string | undefined>)[REFRESH_COOKIE];

  private refreshOptions(req: AppRequest): CookieOptions {
    return {
      httpOnly: true,
      secure: this.env.NODE_ENV === 'production',
      sameSite: 'strict',
      path: `${req.ctx.basePath}/${API}/auth`,
    };
  }

  /** Readable by the page, which echoes it in X-CSRF-Token. Useless without the refresh cookie. */
  private csrfOptions(req: AppRequest): CookieOptions {
    return { ...this.refreshOptions(req), httpOnly: false, path: req.ctx.basePath || '/' };
  }

  private respond(req: AppRequest, res: Response, s: SignedIn) {
    const expires = s.expiresAt;
    res.cookie(REFRESH_COOKIE, s.refreshToken, { ...this.refreshOptions(req), expires });
    res.cookie(CSRF_COOKIE, s.csrfToken, { ...this.csrfOptions(req), expires });
    res.set('cache-control', 'no-store');
    const { id, name, email, role, tenantId } = s.user;
    return {
      accessToken: s.accessToken,
      expiresIn: ACCESS_SECONDS,
      csrfToken: s.csrfToken,
      user: { id, name, email, role, tenantId },
    };
  }
}
