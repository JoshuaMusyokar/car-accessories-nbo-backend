import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { buildLimiter, createLimiters, isTrustedServer } from './rate-limit.ts';

const KEY = 'k'.repeat(40);

function appWith(limit: number, skipKey?: string) {
  const app = express();
  app.use(
    buildLimiter({
      windowMs: 60_000,
      limit,
      message: 'Slow down',
      skip: (req) => isTrustedServer(req.get('x-internal-key'), skipKey),
    }),
  );
  app.get('/', (_req, res) => res.json({ success: true }));
  return app;
}

describe('rate limiting', () => {
  it('answers 429 in the error envelope once the limit is reached', async () => {
    const app = appWith(2);
    await request(app).get('/').expect(200);
    await request(app).get('/').expect(200);
    const res = await request(app).get('/');
    expect(res.status).toBe(429);
    expect(res.body).toEqual({
      success: false,
      error: { code: 'RATE_LIMITED', message: 'Slow down' },
    });
    expect(res.headers.ratelimit).toBeDefined();
  });

  it('exempts the storefront server when it sends the shared key', async () => {
    const app = appWith(1, KEY);
    for (let i = 0; i < 3; i++) {
      await request(app).get('/').set('x-internal-key', KEY).expect(200);
    }
  });

  it('does not exempt a wrong key', async () => {
    const app = appWith(1, KEY);
    await request(app).get('/').set('x-internal-key', 'wrong').expect(200);
    await request(app).get('/').set('x-internal-key', 'wrong').expect(429);
  });

  it('isTrustedServer needs both a configured key and an exact match', () => {
    expect(isTrustedServer(KEY, KEY)).toBe(true);
    expect(isTrustedServer(KEY, undefined)).toBe(false);
    expect(isTrustedServer(undefined, KEY)).toBe(false);
    expect(isTrustedServer(`${KEY}x`, KEY)).toBe(false);
  });

  it('createLimiters(false) lets everything through', async () => {
    const app = express();
    app.use(createLimiters(false).global);
    app.get('/', (_req, res) => res.json({ ok: true }));
    for (let i = 0; i < 5; i++) await request(app).get('/').expect(200);
  });
});
