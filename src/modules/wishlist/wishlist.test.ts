import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetDb } from '../../../tests/helpers/db.ts';
import { createProduct } from '../../../tests/helpers/factories.ts';
import { customerAuth, makeApp, staffAuth } from '../../../tests/helpers/http.ts';
import { prisma } from '../../lib/prisma.ts';

const app = makeApp();
beforeEach(resetDb);

describe('wishlist', () => {
  it('saves products idempotently and lists them as cards, newest first', async () => {
    const { header } = await customerAuth(app);
    const a = await createProduct({ name: 'A', costPrice: 10 });
    const b = await createProduct({ name: 'B' });
    const put = (id: string) =>
      request(app).put(`/api/v1/wishlist/${id}`).set('Authorization', header);

    expect((await put(a.id)).body.data).toEqual([a.id]);
    await put(b.id);
    expect((await put(b.id)).body.data).toEqual([b.id, a.id]);
    expect(await prisma.wishlistItem.count()).toBe(2);

    const list = await request(app).get('/api/v1/wishlist').set('Authorization', header);
    expect(list.headers['cache-control']).toBe('no-store');
    expect(list.body.data.map((i: { product: { name: string } }) => i.product.name)).toEqual([
      'B',
      'A',
    ]);
    expect(list.body.data[1].product).not.toHaveProperty('costPrice');

    const removed = await request(app)
      .delete(`/api/v1/wishlist/${b.id}`)
      .set('Authorization', header);
    expect(removed.body.data).toEqual([a.id]);
    expect(
      (await request(app).get('/api/v1/wishlist/ids').set('Authorization', header)).body.data,
    ).toEqual([a.id]);
  });

  it('hides products that leave the shop and refuses to save them', async () => {
    const { header } = await customerAuth(app);
    const p = await createProduct();
    await request(app).put(`/api/v1/wishlist/${p.id}`).set('Authorization', header);
    await prisma.product.update({ where: { id: p.id }, data: { status: 'INACTIVE' } });
    expect(
      (await request(app).get('/api/v1/wishlist').set('Authorization', header)).body.data,
    ).toEqual([]);

    const draft = await createProduct({ status: 'DRAFT' });
    expect(
      (await request(app).put(`/api/v1/wishlist/${draft.id}`).set('Authorization', header)).status,
    ).toBe(404);
  });

  it('merges hearts saved while signed out, skipping unknown products', async () => {
    const { header } = await customerAuth(app);
    const [a, b] = [await createProduct(), await createProduct()];
    await request(app).put(`/api/v1/wishlist/${a.id}`).set('Authorization', header);
    const res = await request(app)
      .post('/api/v1/wishlist/merge')
      .set('Authorization', header)
      .send({ productIds: [a.id, b.id, 'missing', b.id] });
    expect(res.status).toBe(200);
    expect([...res.body.data].sort()).toEqual([a.id, b.id].sort());
  });

  it('keeps each shopper to their own list and needs a shop sign-in', async () => {
    const one = await customerAuth(app);
    const two = await customerAuth(app);
    const p = await createProduct();
    await request(app).put(`/api/v1/wishlist/${p.id}`).set('Authorization', one.header);
    expect(
      (await request(app).get('/api/v1/wishlist/ids').set('Authorization', two.header)).body.data,
    ).toEqual([]);
    // Removing from someone else's list is a no-op on theirs.
    await request(app).delete(`/api/v1/wishlist/${p.id}`).set('Authorization', two.header);
    expect(await prisma.wishlistItem.count()).toBe(1);

    expect((await request(app).get('/api/v1/wishlist')).status).toBe(401);
    const staff = await staffAuth(app);
    expect(
      (await request(app).get('/api/v1/wishlist').set('Authorization', staff.header)).status,
    ).toBe(401);
  });
});
