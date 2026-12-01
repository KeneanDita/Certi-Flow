import { describe, expect, it, vi } from 'vitest';
import { ApiError, createApi } from './api.js';

const user = { id: '1', name: 'L', email: 'l@x.test', role: 'learner', tenantId: 't' };
const json = (status: number, body: unknown) =>
  new Response(status === 204 ? null : JSON.stringify(body), { status });
const signedIn = (token: string) => json(200, { accessToken: token, csrfToken: 'c', user });
const denied = () => json(401, { code: 'unauthenticated', message: 'Sign in.', details: [] });

function setup(handler: (path: string, init: RequestInit) => Response | Promise<Response>) {
  const onUser = vi.fn();
  const fetch = vi.fn((url: RequestInfo | URL, init?: RequestInit) =>
    Promise.resolve(handler(String(url).replace('/t/acme/api/v1', ''), init ?? {})),
  );
  const api = createApi({
    base: '/t/acme',
    fetch: fetch as unknown as typeof globalThis.fetch,
    readCookie: () => 'other=1; cf_csrf=tenant-csrf; cf_csrf=platform-csrf',
    lock: (_, fn) => fn(),
    onUser,
  });
  return { api, fetch, onUser };
}
const auth = (init: RequestInit) => (init.headers as Record<string, string>).authorization;

describe('api client', () => {
  it('refreshes once for concurrent 401s and retries each request', async () => {
    let refreshes = 0;
    const { api } = setup((path, init) => {
      if (path === '/auth/refresh') {
        refreshes += 1;
        expect((init.headers as Record<string, string>)['x-csrf-token']).toBe('tenant-csrf');
        return signedIn('fresh');
      }
      return auth(init) === 'Bearer fresh' ? json(200, { path }) : denied();
    });
    const results = await Promise.all([api.get('/a'), api.get('/b'), api.get('/c')]);
    expect(results).toEqual([{ path: '/a' }, { path: '/b' }, { path: '/c' }]);
    expect(refreshes).toBe(1);
  });

  it('signs out when refresh is refused, and does not loop', async () => {
    const { api, fetch, onUser } = setup(denied);
    await expect(api.get('/a')).rejects.toMatchObject({ status: 401, code: 'unauthenticated' });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(onUser).toHaveBeenLastCalledWith(null);
  });

  it('does not sign out because the server is down', async () => {
    const { api, onUser } = setup(() => json(503, {}));
    await expect(api.resume()).rejects.toBeInstanceOf(ApiError);
    expect(onUser).not.toHaveBeenCalled();
  });

  it('normalizes network failures and unexpected bodies', async () => {
    const offline = setup(() => Promise.reject(new TypeError('x')));
    await expect(offline.api.login('a', 'b')).rejects.toMatchObject({ code: 'offline' });
    const html = setup(() => new Response('<html>', { status: 502 }));
    await expect(html.api.login('a', 'b')).rejects.toMatchObject({
      status: 502,
      code: 'unexpected',
    });
  });

  it('does not refresh when a login is rejected', async () => {
    const { api, fetch } = setup(denied);
    await expect(api.login('a', 'b')).rejects.toMatchObject({ status: 401 });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('forgets the user on logout', async () => {
    const { api, onUser } = setup((path) =>
      path === '/auth/login' ? signedIn('t') : json(204, null),
    );
    await api.login('a', 'b');
    expect(onUser).toHaveBeenLastCalledWith(user);
    await api.logout();
    expect(onUser).toHaveBeenLastCalledWith(null);
  });
});
