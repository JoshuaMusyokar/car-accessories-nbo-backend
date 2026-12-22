import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { urls } from '../src/config/env.ts';
import { resetDb } from './helpers/db.ts';
import { createProduct } from './helpers/factories.ts';
import { customerAuth, makeApp, staffAuth, storefrontCookie } from './helpers/http.ts';

const app = makeApp();
beforeEach(resetDb);

describe('security', () => {
  it('refuses cookie-only auth requests from another site (CSRF)', async () => {
    const me = await customerAuth(app);
    const refresh = (origin?: string, path = '/api/v1/auth/refresh') => {
      const req = request(app).post(path).set('Cookie', me.cookie);
      return origin ? req.set('Origin', origin) : req;
    };
    expect((await refresh('https://evil.example')).status).toBe(403);
    expect((await refresh('https://evil.example', '/api/v1/auth/logout')).status).toBe(403);
    // The admin cookie endpoints only trust the admin app, and the reverse.
    expect((await refresh(urls.storefront, '/api/v1/admin/auth/refresh')).status).toBe(403);
    const ok = await refresh(urls.storefront);
    expect(ok.status).toBe(200);
    // No Origin (server-side call): allowed, rotated cookie works.
    const again = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', storefrontCookie(ok)!);
    expect(again.status).toBe(200);
  });

  it('never trusts other origins for CORS', async () => {
    const evil = await request(app).get('/api/v1/products').set('Origin', 'https://evil.example');
    expect(evil.headers['access-control-allow-origin']).toBeUndefined();
    const good = await request(app).get('/api/v1/products').set('Origin', urls.storefront);
    expect(good.headers['access-control-allow-origin']).toBe(urls.storefront);
    expect(good.headers['access-control-allow-credentials']).toBe('true');
  });

  it('sends hardening headers and no framework banner', async () => {
    const res = await request(app).get('/api/v1/products');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['strict-transport-security']).toBeDefined();
    expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
  });

  it('rate-limits review writing and every password-checking docs route', async () => {
    const limited = makeApp({ rateLimits: true, protectDocs: false });
    const me = await customerAuth(limited);
    const product = await createProduct();
    const review = await request(limited)
      .post('/api/v1/reviews')
      .set('Authorization', me.header)
      .send({ productId: product.id, rating: 5 });
    expect(review.headers['ratelimit-policy']).toMatch(/"reviews"|q=20/);
    for (const path of ['/api/docs', '/api/docs/openapi.json', '/api/docs/swagger-init.js']) {
      const res = await request(limited).get(path);
      expect(res.headers['ratelimit-policy'], path).toBeDefined();
    }
  });

  it('loads the API docs UI only with Subresource Integrity checks', async () => {
    const html = (await request(app).get('/api/docs')).text;
    const external = html.match(/<(script|link)[^>]+unpkg\.com[^>]*>/g) ?? [];
    expect(external).toHaveLength(2);
    for (const tag of external) expect(tag).toMatch(/integrity="sha384-[A-Za-z0-9+/=]{64}"/);
  });

  it('answers malformed input with 400, never 500', async () => {
    const charset = await request(app)
      .post('/api/v1/auth/login')
      .set('Content-Type', 'application/json; charset=bogus-charset')
      .send('{"identifier":"a@b.co","password":"x"}');
    expect(charset.status).toBe(400);
    expect(charset.body.error.code).toBe('VALIDATION_ERROR');

    const badJson = await request(app)
      .post('/api/v1/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"identifier":');
    expect(badJson.status).toBe(400);

    const badUrl = await request(app).get('/api/v1/products/%E0%A4%A');
    expect(badUrl.status).toBeLessThan(500);

    const polluted = await request(app)
      .get('/api/v1/products')
      .query('__proto__[admin]=1&constructor[prototype][admin]=1&sort=newest&sort=price_asc');
    expect(polluted.status).toBeLessThan(500);
    expect(({} as Record<string, unknown>).admin).toBeUndefined();

    const huge = await request(app)
      .post('/api/v1/auth/login')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ identifier: 'x'.repeat(1_100_000), password: 'x' }));
    expect(huge.status).toBe(413);
  });

  it('keeps tokens, hashes and cost prices out of responses', async () => {
    const me = await customerAuth(app);
    const meRes = await request(app).get('/api/v1/auth/me').set('Authorization', me.header);
    const product = await createProduct({ costPrice: 400 });
    const pub = await request(app).get(`/api/v1/products/${product.slug}`);
    const admin = await staffAuth(app, 'ADMIN');
    const staffMe = await request(app).get('/api/v1/auth/me').set('Authorization', admin.header);
    for (const body of [meRes.body, pub.body, staffMe.body]) {
      const text = JSON.stringify(body);
      expect(text).not.toMatch(/passwordHash|tokenHash|refreshToken|\$2[aby]\$/);
    }
    expect(JSON.stringify(pub.body)).not.toContain('costPrice');
  });
});
