import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { clientIp } from './client-ip.ts';
import { buildLimiter } from './rate-limit.ts';

const KEY = 'k'.repeat(40);

function app(key: string | undefined) {
  const a = express();
  a.use(clientIp(key));
  a.get('/', (req, res) => res.json({ ip: req.ip }));
  return a;
}

describe('client IP from the storefront relay', () => {
  it('uses x-client-ip when the internal key is valid', async () => {
    const res = await request(app(KEY))
      .get('/')
      .set('x-internal-key', KEY)
      .set('x-client-ip', '41.90.1.2');
    expect(res.body.ip).toBe('41.90.1.2');
    const v6 = await request(app(KEY))
      .get('/')
      .set('x-internal-key', KEY)
      .set('x-client-ip', '2c0f:fe38::1');
    expect(v6.body.ip).toBe('2c0f:fe38::1');
  });

  it('ignores the header without the key, with a wrong key, or with no key configured', async () => {
    for (const [a, key] of [
      [app(KEY), undefined],
      [app(KEY), 'x'.repeat(40)],
      [app(undefined), KEY],
    ] as const) {
      let r = request(a).get('/').set('x-client-ip', '41.90.1.2');
      if (key) r = r.set('x-internal-key', key);
      expect((await r).body.ip).not.toBe('41.90.1.2');
    }
  });

  it('ignores anything that is not a single IP address', async () => {
    for (const bad of ['41.90.1.2, 10.0.0.1', 'localhost', '999.1.1.1', '']) {
      const res = await request(app(KEY))
        .get('/')
        .set('x-internal-key', KEY)
        .set('x-client-ip', bad);
      expect(res.body.ip).not.toBe(bad);
    }
  });

  it('gives each relayed shopper their own rate-limit bucket', async () => {
    const a = express();
    a.use(clientIp(KEY));
    a.use(buildLimiter({ windowMs: 60_000, limit: 1, message: 'Slow down' }));
    a.get('/', (_req, res) => res.json({ ok: true }));
    const as = (ip: string) =>
      request(a).get('/').set('x-internal-key', KEY).set('x-client-ip', ip);
    await as('41.90.1.2').expect(200);
    await as('41.90.1.3').expect(200);
    await as('41.90.1.2').expect(429);
  });
});
