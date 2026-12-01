import type { Role } from '@certiflow/shared';

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  tenantId: string | null;
}
interface SignedIn {
  accessToken: string;
  csrfToken: string;
  user: User;
}

/** Every failure, including no connection, in one shape that is safe to show. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: unknown[] = [],
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface ApiOptions {
  /** '/t/{slug}', or '' on a tenant subdomain and for super-admins. */
  base: string;
  fetch?: typeof fetch;
  readCookie?: () => string;
  /** Runs `fn` while no other tab is refreshing. */
  lock?: <T>(name: string, fn: () => Promise<T>) => Promise<T>;
  onUser?: (user: User | null) => void;
}

const browserLock = async <T>(name: string, fn: () => Promise<T>): Promise<T> =>
  navigator.locks ? ((await navigator.locks.request(name, fn)) as T) : fn();

async function toError(res: Response): Promise<ApiError> {
  const body = (await res.json().catch(() => null)) as Partial<ApiError> | null;
  return new ApiError(
    res.status,
    typeof body?.code === 'string' ? body.code : 'unexpected',
    typeof body?.message === 'string' ? body.message : 'Something went wrong. Try again.',
    Array.isArray(body?.details) ? body.details : [],
  );
}

/**
 * The access token lives only in memory. A 401 triggers one refresh, shared by all waiting
 * requests and serialized across tabs: refresh tokens are single-use, and presenting one twice
 * would look like theft and sign the user out everywhere.
 */
export function createApi(options: ApiOptions) {
  const { base, onUser } = options;
  const send = options.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  const readCookie = options.readCookie ?? (() => document.cookie);
  const lock = options.lock ?? browserLock;
  let accessToken: string | null = null;
  let refreshing: Promise<boolean> | null = null;

  const request = async (path: string, init: RequestInit): Promise<Response> => {
    try {
      return await send(`${base}/api/v1${path}`, { credentials: 'same-origin', ...init });
    } catch {
      throw new ApiError(0, 'offline', 'Could not reach the server. Check your connection.');
    }
  };
  // Read at the time of use: another tab may have rotated it. The most specific path comes first.
  const csrf = () => ({
    'x-csrf-token': /(?:^|;\s*)cf_csrf=([^;]*)/.exec(readCookie())?.[1] ?? '',
  });
  const accept = (result: SignedIn) => {
    accessToken = result.accessToken;
    onUser?.(result.user);
    return result.user;
  };
  const clear = () => {
    accessToken = null;
    onUser?.(null);
  };

  /** True when signed in. Throws when the server could not answer, which is not a sign-out. */
  const refresh = (): Promise<boolean> => {
    refreshing ??= lock(`certiflow-refresh:${base}`, async () => {
      if (!csrf()['x-csrf-token']) {
        clear();
        return false;
      }
      const res = await request('/auth/refresh', { method: 'POST', headers: csrf() });
      if (res.ok) {
        accept((await res.json()) as SignedIn);
        return true;
      }
      if (res.status === 401 || res.status === 403) {
        clear();
        return false;
      }
      throw await toError(res);
    }).finally(() => {
      refreshing = null;
    });
    return refreshing;
  };

  const call = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const attempt = () =>
      request(path, {
        method,
        headers: {
          ...(accessToken && { authorization: `Bearer ${accessToken}` }),
          ...(body !== undefined && { 'content-type': 'application/json' }),
        },
        ...(body !== undefined && { body: JSON.stringify(body) }),
      });
    const used = accessToken;
    let res = await attempt();
    if (res.status === 401) {
      // Another request may have refreshed while this one was in flight.
      const renewed = accessToken !== used && accessToken !== null ? true : await refresh();
      if (renewed) res = await attempt();
    }
    if (!res.ok) throw await toError(res);
    return (res.status === 204 ? undefined : await res.json()) as T;
  };

  return {
    get: <T>(path: string) => call<T>('GET', path),
    post: <T>(path: string, body: unknown = {}) => call<T>('POST', path, body),
    put: <T>(path: string, body: unknown) => call<T>('PUT', path, body),
    patch: <T>(path: string, body: unknown) => call<T>('PATCH', path, body),
    delete: <T>(path: string) => call<T>('DELETE', path),
    /** Restores the session after a page load. */
    resume: refresh,
    async login(email: string, password: string): Promise<User> {
      const res = await request('/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      if (!res.ok) throw await toError(res);
      return accept((await res.json()) as SignedIn);
    },
    async logout(): Promise<void> {
      const res = await request('/auth/logout', { method: 'POST', headers: csrf() });
      if (!res.ok && res.status !== 401 && res.status !== 403) throw await toError(res);
      clear();
    },
  };
}
export type Api = ReturnType<typeof createApi>;
