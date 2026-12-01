import { describe, expect, it } from 'vitest';
import {
  AppError,
  cursorSchema,
  encodeCursor,
  errorSchema,
  forbidden,
  notFound,
  pageQuerySchema,
  toPage,
  unauthenticated,
} from '../src/index.js';

const cursor = { t: '2026-12-01T10:00:00.000Z', id: '7d444840-9dc0-41d1-b245-5ffdce74fad2' };

describe('pagination', () => {
  it('round-trips cursors', () => {
    expect(cursorSchema.parse(encodeCursor(cursor))).toEqual(cursor);
  });

  it.each(['', '!!', btoa('{}'), btoa('{"t":"x","id":"y"}')])('rejects cursor %j', (value) => {
    expect(cursorSchema.safeParse(value).success).toBe(false);
  });

  it('limits pages to 100', () => {
    expect(pageQuerySchema.parse({})).toEqual({ limit: 25 });
    expect(pageQuerySchema.parse({ limit: '100' }).limit).toBe(100);
    for (const limit of ['0', '101', 'x', '1.5']) {
      expect(pageQuerySchema.safeParse({ limit }).success).toBe(false);
    }
  });

  it('returns a next cursor only when there are more rows', () => {
    expect(toPage([1, 2, 3], 2, () => cursor)).toEqual({
      items: [1, 2],
      nextCursor: encodeCursor(cursor),
    });
    expect(toPage([1, 2], 2, () => cursor).nextCursor).toBeNull();
    expect(toPage([], 2, () => cursor)).toEqual({ items: [], nextCursor: null });
  });
});

describe('errors', () => {
  it('have the contract shape', () => {
    for (const e of [notFound(), unauthenticated(), forbidden(), new AppError(409, 'x', 'y')]) {
      expect(errorSchema.safeParse(e.toBody()).success).toBe(true);
    }
  });
});
