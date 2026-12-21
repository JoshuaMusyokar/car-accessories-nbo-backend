import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import type * as PrismaModule from '../src/lib/prisma.ts';

vi.mock('../src/lib/prisma.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof PrismaModule>()),
  pingDatabase: vi.fn().mockRejectedValue(new Error('connection refused')),
}));

const { makeApp } = await import('./helpers/http.ts');

describe('GET /health when the database is down', () => {
  it('answers 503 without leaking the database error', async () => {
    const res = await request(makeApp()).get('/health');
    expect(res.status).toBe(503);
    expect(res.body).toEqual({
      success: false,
      error: { code: 'INTERNAL_ERROR', message: 'Database unavailable' },
    });
  });
});
