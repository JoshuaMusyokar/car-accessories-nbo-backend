import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { makeApp } from './helpers/http.ts';

const app = makeApp();

describe('GET /health', () => {
  it('reports ok when the database answers', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, data: { status: 'ok', db: 'ok' } });
    expect(res.headers['cache-control']).toBe('no-store');
  });
});

describe('GET /api/v1', () => {
  it('describes the API in the success envelope', async () => {
    const res = await request(app).get('/api/v1');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      success: true,
      data: {
        name: 'Car Accessories NBO API',
        version: 'v1',
        currency: 'KES',
        docs: 'http://localhost:4000/api/docs',
      },
    });
    expect(res.headers['cache-control']).toBe('no-store');
  });
});

describe('errors', () => {
  it('answers unknown routes with a NOT_FOUND envelope', async () => {
    const res = await request(app).get('/api/v1/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      success: false,
      error: { code: 'NOT_FOUND', message: 'Route GET /api/v1/does-not-exist not found' },
    });
  });

  it('rejects malformed JSON with VALIDATION_ERROR', async () => {
    const res = await request(app)
      .post('/api/v1')
      .set('Content-Type', 'application/json')
      .send('{"broken":');
    expect(res.status).toBe(400);
    expect(res.body.error).toEqual({ code: 'VALIDATION_ERROR', message: 'Malformed JSON body' });
  });

  it('rejects bodies over 1 MB with PAYLOAD_TOO_LARGE', async () => {
    const res = await request(app)
      .post('/api/v1')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ text: 'x'.repeat(1024 * 1024 + 10) }));
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });
});

describe('request id', () => {
  it('generates an x-request-id when none is sent', async () => {
    const res = await request(app).get('/api/v1');
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('echoes a well-formed incoming x-request-id', async () => {
    const res = await request(app).get('/api/v1').set('x-request-id', 'abc-123');
    expect(res.headers['x-request-id']).toBe('abc-123');
  });

  it('replaces a malformed incoming x-request-id', async () => {
    const res = await request(app).get('/api/v1').set('x-request-id', 'bad id <script>');
    expect(res.headers['x-request-id']).not.toBe('bad id <script>');
  });
});

describe('security headers and CORS', () => {
  it('sets helmet headers and hides the framework', async () => {
    const res = await request(app).get('/api/v1');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('allows the storefront and admin origins with credentials', async () => {
    for (const origin of ['http://localhost:3000', 'http://localhost:5173']) {
      const res = await request(app).get('/api/v1').set('Origin', origin);
      expect(res.headers['access-control-allow-origin']).toBe(origin);
      expect(res.headers['access-control-allow-credentials']).toBe('true');
    }
  });

  it('does not allow other origins', async () => {
    const res = await request(app).get('/api/v1').set('Origin', 'https://evil.example');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('API docs', () => {
  it('serves the OpenAPI document generated from the route schemas', async () => {
    const res = await request(app).get('/api/docs/openapi.json');
    expect(res.status).toBe(200);
    expect(res.body.openapi).toBe('3.0.3');
    expect(res.body.info.title).toBe('Car Accessories NBO API');
    expect(res.body.paths['/api/v1']).toBeDefined();
  });

  it('serves the Swagger UI page', async () => {
    const res = await request(app).get('/api/docs');
    expect(res.status).toBe(200);
    expect(res.text).toContain('swagger-ui');
  });
});
