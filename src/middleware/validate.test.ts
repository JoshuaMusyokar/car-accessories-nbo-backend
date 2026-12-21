import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createApiRouter } from '../lib/api-router.ts';
import { paginationQuery } from '../utils/pagination.ts';
import { ok } from '../utils/response.ts';
import { queryBoolean } from '../utils/zod.ts';
import { errorHandler } from './error-handler.ts';

function testApp() {
  const r = createApiRouter({ path: '/widgets', tag: 'Test' });
  r.get(
    '/',
    { summary: 'List', query: paginationQuery.extend({ inStock: queryBoolean.optional() }) },
    (req, res) => ok(res, req.query),
  );
  r.post(
    '/:id',
    {
      summary: 'Update',
      params: z.object({ id: z.string().min(3) }),
      body: z.object({ name: z.string().trim().min(1), qty: z.number().int() }).strict(),
    },
    (req, res) => ok(res, { id: req.params.id, ...req.body }),
  );
  const app = express();
  app.use(express.json());
  app.use(r.router);
  app.use(errorHandler);
  return app;
}

describe('validate (via createApiRouter)', () => {
  const app = testApp();

  it('coerces and defaults query values', async () => {
    const res = await request(app).get('/?page=2&inStock=yes');
    expect(res.body.data).toEqual({ page: 2, limit: 24, inStock: true });
  });

  it('rejects a limit over the maximum', async () => {
    const res = await request(app).get('/?limit=500');
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toBe('limit');
  });

  it('parses and trims the body', async () => {
    const res = await request(app).post('/abc').send({ name: '  Seat cover ', qty: 2 });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ id: 'abc', name: 'Seat cover', qty: 2 });
  });

  it('reports every invalid field, and unknown keys on strict bodies', async () => {
    const res = await request(app).post('/abc').send({ name: '', qty: 1.5, isAdmin: true });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    const paths = res.body.error.details.map((d: { path: string }) => d.path);
    expect(paths).toEqual(expect.arrayContaining(['name', 'qty']));
    expect(JSON.stringify(res.body.error.details)).toContain('isAdmin');
  });

  it('validates route params', async () => {
    const res = await request(app).post('/ab').send({ name: 'x', qty: 1 });
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toBe('id');
  });
});
