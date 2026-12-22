import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetDb } from '../../../tests/helpers/db.ts';
import { createBrand, createProduct } from '../../../tests/helpers/factories.ts';
import { makeApp, staffAuth } from '../../../tests/helpers/http.ts';
import { png } from '../../../tests/helpers/images.ts';
import { prisma } from '../../lib/prisma.ts';

const app = makeApp();
beforeEach(resetDb);

describe('brands', () => {
  it('lists active brands with active product counts for the storefront', async () => {
    const baseus = await createBrand({ name: 'Baseus', slug: 'baseus' });
    const old = await createBrand({ name: 'Old', slug: 'old' });
    await prisma.brand.update({ where: { id: old.id }, data: { status: 'INACTIVE' } });
    await createProduct({ brandId: baseus.id });
    await createProduct({ brandId: baseus.id, status: 'DRAFT' });

    const res = await request(app).get('/api/v1/brands');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([expect.objectContaining({ slug: 'baseus', productCount: 1 })]);
    expect((await request(app).get('/api/v1/brands/old')).status).toBe(404);
    expect((await request(app).get('/api/v1/brands/baseus')).body.data.name).toBe('Baseus');
  });

  it('creates, renames and refuses duplicates', async () => {
    const { header } = await staffAuth(app, 'ADMIN');
    const created = await request(app)
      .post('/api/v1/admin/brands')
      .set('Authorization', header)
      .send({ name: 'Ugreen', isFeatured: true });
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({ slug: 'ugreen', status: 'ACTIVE', productCount: 0 });

    const dup = await request(app)
      .post('/api/v1/admin/brands')
      .set('Authorization', header)
      .send({ name: 'UGREEN' });
    expect(dup.status).toBe(409);

    const renamed = await request(app)
      .patch(`/api/v1/admin/brands/${created.body.data.id}`)
      .set('Authorization', header)
      .send({ name: 'UGREEN Tech', description: '  ' });
    expect(renamed.status).toBe(200);
    expect(renamed.body.data).toMatchObject({
      name: 'UGREEN Tech',
      slug: 'ugreen',
      description: null,
    });
    const log = await prisma.auditLog.findFirst({ where: { action: 'brand.update' } });
    expect(log?.changes).toMatchObject({ after: { name: 'UGREEN Tech' } });
  });

  it('only deletes brands without products, and handles logos', async () => {
    const { header } = await staffAuth(app);
    const used = await createBrand();
    await createProduct({ brandId: used.id });
    expect(
      (await request(app).delete(`/api/v1/admin/brands/${used.id}`).set('Authorization', header))
        .status,
    ).toBe(409);

    const free = await createBrand();
    const logo = await request(app)
      .post(`/api/v1/admin/brands/${free.id}/logo`)
      .set('Authorization', header)
      .attach('image', await png(), { filename: 'logo.png', contentType: 'image/png' });
    expect(logo.status).toBe(200);
    expect(logo.body.data.logo.url).toContain('/uploads/brands/');
    const path = new URL(logo.body.data.logo.url).pathname;

    expect(
      (await request(app).delete(`/api/v1/admin/brands/${free.id}`).set('Authorization', header))
        .status,
    ).toBe(204);
    expect((await request(app).get(path)).status).toBe(404);
  });
});
