import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetDb } from '../../../tests/helpers/db.ts';
import { createProduct, createStaff } from '../../../tests/helpers/factories.ts';
import { customerAuth, makeApp, staffAuth } from '../../../tests/helpers/http.ts';
import { placeTestOrder } from '../../../tests/helpers/orders.ts';
import { prisma } from '../../lib/prisma.ts';

const app = makeApp();
beforeEach(resetDb);

const write = (header: string, body: object) =>
  request(app).post('/api/v1/reviews').set('Authorization', header).send(body);

describe('reviews', () => {
  it('runs a review from submission through moderation to the product rating', async () => {
    const inventory = await createStaff('INVENTORY_MANAGER');
    const product = await createProduct();
    const alice = await customerAuth(app);
    const bob = await customerAuth(app);

    const a = await write(alice.header, { productId: product.id, rating: 5, title: 'Great fit' });
    expect(a.status).toBe(201);
    expect(a.body.data).toMatchObject({ status: 'PENDING', isVerifiedPurchase: false, rating: 5 });
    expect(
      await prisma.notification.count({ where: { userId: inventory.id, type: 'NEW_REVIEW' } }),
    ).toBe(1);

    // One review per product.
    expect((await write(alice.header, { productId: product.id, rating: 4 })).status).toBe(409);

    const b = await write(bob.header, { productId: product.id, rating: 2, comment: 'Meh' });
    const reviewsUrl = `/api/v1/products/${product.slug}/reviews`;
    // Nothing public until approved.
    const empty = await request(app).get(reviewsUrl);
    expect(empty.body.data).toMatchObject({ summary: { count: 0, average: 0 }, items: [] });

    const admin = await staffAuth(app, 'INVENTORY_MANAGER');
    const moderate = (id: string, body: object) =>
      request(app)
        .patch(`/api/v1/admin/reviews/${id}/moderate`)
        .set('Authorization', admin.header)
        .send(body);
    expect(
      (await moderate(a.body.data.id, { status: 'APPROVED', adminReply: 'Thanks!' })).status,
    ).toBe(200);
    expect((await moderate(b.body.data.id, { status: 'APPROVED' })).status).toBe(200);

    const pub = await request(app).get(reviewsUrl).query({ sort: 'lowest' });
    expect(pub.body.data.summary).toMatchObject({
      count: 2,
      average: 3.5,
      distribution: { '5': 1, '2': 1, '1': 0 },
    });
    expect(pub.body.data.items[0]).toMatchObject({ rating: 2, comment: 'Meh' });
    expect(pub.body.data.items[1]).toMatchObject({ adminReply: 'Thanks!' });
    expect(pub.body.data.items[0].authorName).toMatch(/^\S+( [A-Z]\.)?$/);
    expect(JSON.stringify(pub.body)).not.toContain(bob.user.email);
    expect(pub.headers['cache-control']).toContain('public');

    // Rejecting recomputes the rating; editing sends a review back to moderation.
    await moderate(b.body.data.id, { status: 'REJECTED' });
    let row = await prisma.product.findUniqueOrThrow({ where: { id: product.id } });
    expect([Number(row.ratingAverage), row.ratingCount]).toEqual([5, 1]);

    const edit = await request(app)
      .patch(`/api/v1/reviews/${a.body.data.id}`)
      .set('Authorization', alice.header)
      .send({ rating: 4 });
    expect(edit.body.data).toMatchObject({ status: 'PENDING', rating: 4 });
    row = await prisma.product.findUniqueOrThrow({ where: { id: product.id } });
    expect([Number(row.ratingAverage), row.ratingCount]).toEqual([0, 0]);

    // Customers cannot touch each other's reviews.
    expect(
      (
        await request(app)
          .delete(`/api/v1/reviews/${a.body.data.id}`)
          .set('Authorization', bob.header)
      ).status,
    ).toBe(404);
    const mine = await request(app).get('/api/v1/reviews/mine').set('Authorization', alice.header);
    expect(mine.body.data).toHaveLength(1);
    expect(mine.body.data[0].product.id).toBe(product.id);

    const counts = await request(app)
      .get('/api/v1/admin/reviews/counts')
      .set('Authorization', admin.header);
    expect(counts.body.data).toEqual({ PENDING: 1, APPROVED: 0, REJECTED: 1 });
    const queue = await request(app)
      .get('/api/v1/admin/reviews')
      .query({ status: 'PENDING' })
      .set('Authorization', admin.header);
    expect(queue.body.meta.total).toBe(1);
    expect(queue.body.data[0].customer.email).toBe(alice.user.email);

    const del = await request(app)
      .delete(`/api/v1/admin/reviews/${b.body.data.id}`)
      .set('Authorization', admin.header);
    expect(del.status).toBe(204);
    expect(await prisma.auditLog.count({ where: { entityType: 'Review' } })).toBe(4);
  });

  it('marks a review verified when the customer received the product', async () => {
    const me = await customerAuth(app);
    const { order, product } = await placeTestOrder(app, { header: me.header });
    await prisma.order.update({ where: { id: order.id }, data: { status: 'DELIVERED' } });
    const res = await write(me.header, { productId: product.id, rating: 4 });
    expect(res.body.data.isVerifiedPurchase).toBe(true);
  });

  it('rejects invalid input, hidden products and the wrong roles', async () => {
    const me = await customerAuth(app);
    const draft = await createProduct({ status: 'DRAFT' });
    expect((await write(me.header, { productId: draft.id, rating: 5 })).status).toBe(404);
    const product = await createProduct();
    expect((await write(me.header, { productId: product.id, rating: 6 })).status).toBe(400);
    expect((await write(me.header, { productId: product.id, rating: 5, extra: 1 })).status).toBe(
      400,
    );
    expect(
      (await request(app).post('/api/v1/reviews').send({ productId: product.id, rating: 5 }))
        .status,
    ).toBe(401);
    expect((await request(app).get(`/api/v1/products/${draft.slug}/reviews`)).status).toBe(404);

    const orders = await staffAuth(app, 'ORDER_MANAGER');
    expect(
      (await request(app).get('/api/v1/admin/reviews').set('Authorization', orders.header)).status,
    ).toBe(403);
    expect(
      (await request(app).get('/api/v1/admin/reviews').set('Authorization', me.header)).status,
    ).toBe(401);
  });
});
