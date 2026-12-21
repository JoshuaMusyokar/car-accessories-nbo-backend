import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetDb } from '../../../tests/helpers/db.ts';
import { createCategory, createProduct } from '../../../tests/helpers/factories.ts';
import { customerAuth, makeApp, staffAuth } from '../../../tests/helpers/http.ts';
import { jpeg } from '../../../tests/helpers/images.ts';
import { prisma } from '../../lib/prisma.ts';

const app = makeApp();
beforeEach(resetDb);

describe('GET /categories (storefront)', () => {
  it('returns the active tree with rolled-up active product counts', async () => {
    const parent = await createCategory({ name: 'Floor Mats', slug: 'floor-mats' });
    const child = await createCategory({ name: 'Rubber', slug: 'rubber', parentId: parent.id });
    const hidden = await createCategory({
      name: 'Hidden',
      status: 'INACTIVE',
      parentId: parent.id,
    });
    await createProduct({ categoryId: parent.id });
    await createProduct({ categoryId: child.id });
    await createProduct({ categoryId: child.id, status: 'DRAFT' });
    await createProduct({ categoryId: hidden.id });

    const res = await request(app).get('/api/v1/categories');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toContain('public');
    expect(res.body.data).toHaveLength(1);
    const [root] = res.body.data;
    expect(root).toMatchObject({ slug: 'floor-mats', productCount: 2 });
    expect(root.children).toEqual([expect.objectContaining({ slug: 'rubber', productCount: 1 })]);
  });

  it('shows a category page with breadcrumb, and hides inactive branches', async () => {
    const parent = await createCategory({ name: 'Electronics', slug: 'electronics' });
    await createCategory({ name: 'Chargers', slug: 'chargers', parentId: parent.id });
    const res = await request(app).get('/api/v1/categories/chargers');
    expect(res.status).toBe(200);
    expect(res.body.data.breadcrumb.map((c: { slug: string }) => c.slug)).toEqual([
      'electronics',
      'chargers',
    ]);

    await prisma.category.update({ where: { id: parent.id }, data: { status: 'INACTIVE' } });
    expect((await request(app).get('/api/v1/categories/chargers')).status).toBe(404);
    expect((await request(app).get('/api/v1/categories/nope')).status).toBe(404);
  });
});

describe('/admin/categories', () => {
  it('creates categories with generated, unique slugs and audits them', async () => {
    const { header } = await staffAuth(app, 'INVENTORY_MANAGER');
    const a = await request(app)
      .post('/api/v1/admin/categories')
      .set('Authorization', header)
      .send({ name: 'Seat Covers & Cushions' });
    expect(a.status).toBe(201);
    expect(a.body.data).toMatchObject({ slug: 'seat-covers-and-cushions', parentId: null });

    const child = await request(app)
      .post('/api/v1/admin/categories')
      .set('Authorization', header)
      .send({ name: 'Seat Covers & Cushions', parentId: a.body.data.id });
    expect(child.status).toBe(201);
    expect(child.body.data.slug).toBe('seat-covers-and-cushions-2');
    expect(await prisma.auditLog.count({ where: { action: 'category.create' } })).toBe(2);
  });

  it('rejects duplicate top-level names, unknown parents and a fourth level', async () => {
    const { header } = await staffAuth(app);
    const post = (body: object) =>
      request(app).post('/api/v1/admin/categories').set('Authorization', header).send(body);
    const top = await createCategory({ name: 'Lighting' });
    expect((await post({ name: 'lighting' })).status).toBe(409);
    expect((await post({ name: 'X', parentId: 'missing' })).status).toBe(400);

    const l2 = await createCategory({ parentId: top.id });
    const l3 = await createCategory({ parentId: l2.id });
    const tooDeep = await post({ name: 'Level four', parentId: l3.id });
    expect(tooDeep.status).toBe(400);
    expect(tooDeep.body.error.message).toContain('3 levels');
    expect((await post({ name: 'Bad', unknown: 1 })).status).toBe(400);
  });

  it('refuses to move a category under itself or its children', async () => {
    const { header } = await staffAuth(app);
    const top = await createCategory();
    const child = await createCategory({ parentId: top.id });
    const res = await request(app)
      .patch(`/api/v1/admin/categories/${top.id}`)
      .set('Authorization', header)
      .send({ parentId: child.id });
    expect(res.status).toBe(400);
    expect(res.body.error.message).toContain('under itself');
  });

  it('blocks deleting a category in use unless products are moved', async () => {
    const { header } = await staffAuth(app);
    const doomed = await createCategory();
    const target = await createCategory();
    const product = await createProduct({ categoryId: doomed.id });
    const del = (q = '') =>
      request(app).delete(`/api/v1/admin/categories/${doomed.id}${q}`).set('Authorization', header);

    expect((await del()).status).toBe(409);
    expect((await del(`?reassignTo=${doomed.id}`)).status).toBe(400);
    expect((await del(`?reassignTo=${target.id}`)).status).toBe(204);
    expect((await prisma.product.findUnique({ where: { id: product.id } }))?.categoryId).toBe(
      target.id,
    );

    await createCategory({ parentId: target.id });
    expect(
      (
        await request(app)
          .delete(`/api/v1/admin/categories/${target.id}`)
          .set('Authorization', header)
      ).status,
    ).toBe(409);
  });

  it('reorders siblings only when every sibling is sent', async () => {
    const { header } = await staffAuth(app);
    const [a, b, c] = [await createCategory(), await createCategory(), await createCategory()];
    const reorder = (ids: string[]) =>
      request(app)
        .patch('/api/v1/admin/categories/reorder')
        .set('Authorization', header)
        .send({ parentId: null, ids });
    expect((await reorder([c.id, a.id])).status).toBe(400);
    const res = await reorder([c.id, a.id, b.id]);
    expect(res.status).toBe(200);
    expect(res.body.data.map((n: { id: string }) => n.id)).toEqual([c.id, a.id, b.id]);
  });

  it('uploads and replaces the category image', async () => {
    const { header } = await staffAuth(app);
    const category = await createCategory();
    const upload = async () =>
      request(app)
        .post(`/api/v1/admin/categories/${category.id}/image`)
        .set('Authorization', header)
        .attach('image', await jpeg(900, 600), { filename: 'tile.jpg', contentType: 'image/jpeg' });
    const first = await upload();
    expect(first.status).toBe(200);
    expect(first.body.data.image.thumbUrl).toMatch(/\/uploads\/categories\/[a-f0-9]{24}-sm\.webp$/);
    const second = await upload();
    expect(second.body.data.image.url).not.toBe(first.body.data.image.url);
    expect((await request(app).get(new URL(first.body.data.image.url).pathname)).status).toBe(404);
    expect((await request(app).get(new URL(second.body.data.image.url).pathname)).status).toBe(200);

    const removed = await request(app)
      .delete(`/api/v1/admin/categories/${category.id}/image`)
      .set('Authorization', header);
    expect(removed.body.data.image).toBeNull();
  });

  it('lets any staff member read but only catalogue roles write', async () => {
    const orders = await staffAuth(app, 'ORDER_MANAGER');
    expect(
      (await request(app).get('/api/v1/admin/categories').set('Authorization', orders.header))
        .status,
    ).toBe(200);
    const write = await request(app)
      .post('/api/v1/admin/categories')
      .set('Authorization', orders.header)
      .send({ name: 'Nope' });
    expect(write.status).toBe(403);

    const customer = await customerAuth(app);
    expect(
      (await request(app).get('/api/v1/admin/categories').set('Authorization', customer.header))
        .status,
    ).toBe(401);
    // Signed-out callers get 401 before any validation.
    expect((await request(app).post('/api/v1/admin/categories').send({})).status).toBe(401);
  });
});
