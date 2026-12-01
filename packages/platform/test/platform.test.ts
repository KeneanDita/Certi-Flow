import { describe, expect, it } from 'vitest';
import {
  assertTenantKey,
  createLogger,
  createStorage,
  createTestTransport,
  measured,
  newFileKey,
  SIGNED_LINK_SECONDS,
} from '../src/index.js';

const A = 'a0000000-0000-4000-8000-000000000001';
const B = 'b0000000-0000-4000-8000-000000000001';

describe('storage keys', () => {
  it('are random, tenant-prefixed, and accepted only for that tenant', () => {
    const key = newFileKey(A, 'pdf');
    expect(key).toMatch(new RegExp(`^tenants/${A}/[0-9a-f-]{36}\\.pdf$`));
    expect(newFileKey(A, 'pdf')).not.toBe(key);
    expect(() => assertTenantKey(A, key)).not.toThrow();
    expect(() => assertTenantKey(B, key)).toThrow();
  });

  it.each([
    `tenants/${A}/../${B}/x.pdf`,
    `tenants/${A}/x/y.pdf`,
    `tenants/${A}`,
    `/tenants/${A}/00000000-0000-4000-8000-000000000000.pdf`,
    `tenants/${A}/00000000-0000-4000-8000-000000000000.pdf/..`,
  ])('rejects %s', (key) => {
    expect(() => assertTenantKey(A, key)).toThrow();
  });

  it.each(['../x', 'a/b', '', 'PDF'])('rejects extension %j', (ext) => {
    expect(() => newFileKey(A, ext)).toThrow();
  });

  it('signs links that expire in 5 minutes, for the owner only', async () => {
    const storage = createStorage({
      endpoint: 'http://127.0.0.1:1',
      region: 'us-east-1',
      bucket: 'b',
      accessKey: 'x',
      secretKey: 'y',
    });
    const key = newFileKey(A, 'pdf');
    const link = new URL(await storage.signedLink(A, key, 'a"b\r\n.pdf'));
    expect(SIGNED_LINK_SECONDS).toBe(300);
    expect(link.searchParams.get('X-Amz-Expires')).toBe('300');
    expect(link.searchParams.get('response-content-disposition')).toBe(
      'attachment; filename="a_b__.pdf"',
    );
    await expect(storage.signedLink(B, key, 'x.pdf')).rejects.toThrow();
    storage.close();
  });
});

describe('telemetry', () => {
  it('redacts secrets in logs', () => {
    const lines: string[] = [];
    const log = createLogger('t', 'info', { write: (line: string) => void lines.push(line) });
    log.info({ password: 'p-1', req: { headers: { authorization: 'p-2', cookie: 'p-3' } } }, 'm');
    expect(lines.join('')).not.toMatch(/p-[123]/);
  });

  it('returns results and rethrows errors', async () => {
    await expect(measured('job', 'x', {}, async () => 1)).resolves.toBe(1);
    await expect(
      measured('job', 'x', {}, async () => Promise.reject(new Error('boom'))),
    ).rejects.toThrow('boom');
  });
});

describe('test email transport', () => {
  it('records and can fail', async () => {
    const t = createTestTransport();
    const email = { id: '1', to: 'a@x.test', subject: 's', text: 't' };
    t.failNext(1);
    await expect(t.send(email)).rejects.toThrow();
    await t.send(email);
    expect(t.sent).toEqual([email]);
  });
});
