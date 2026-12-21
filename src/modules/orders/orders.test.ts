import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetDb } from '../../../tests/helpers/db.ts';
import {
  createCoupon,
  createProduct,
  createSettings,
  createZone,
} from '../../../tests/helpers/factories.ts';
import { customerAuth, makeApp, staffAuth } from '../../../tests/helpers/http.ts';
import { testOutbox } from '../../lib/mailer.ts';
import { prisma } from '../../lib/prisma.ts';

const app = makeApp();
beforeEach(async () => {
  await resetDb();
  testOutbox.length = 0;
});

const address = {
  recipientName: 'Achieng Test',
  phone: '0711 222 333',
  county: 'Nairobi',
  town: 'Westlands',
};
const contact = { fullName: 'Achieng Test', email: 'achieng@example.com', phone: '0711222333' };

/** Places an order through the API (as a customer when `header` is given, else as a guest). */
async function order(
  opts: { header?: string; quantity?: number; coupon?: string; pickup?: boolean } = {},
) {
  const zone =
    (await prisma.deliveryZone.findFirst()) ?? (await createZone({ towns: ['Westlands'] }));
  const product = await createProduct({ price: 1000, stockQuantity: 10 });
  let add = request(app).post('/api/v1/cart/items');
  if (opts.header) add = add.set('Authorization', opts.header);
  const cart = await add.send({ productId: product.id, quantity: opts.quantity ?? 2 });
  const token = cart.body.data.cartToken as string | null;
  const auth = (req: request.Test) => {
    if (opts.header) req = req.set('Authorization', opts.header);
    if (token) req = req.set('x-cart-token', token);
    return req;
  };
  if (opts.coupon) await auth(request(app).post('/api/v1/cart/coupon')).send({ code: opts.coupon });
  const res = await auth(request(app).post('/api/v1/checkout'))
    .set('Idempotency-Key', randomUUID())
    .send(
      opts.pickup
        ? { deliveryMethod: 'PICKUP', contact }
        : { address, contact, deliveryZoneId: zone.id },
    );
  if (res.status !== 201) throw new Error(JSON.stringify(res.body));
  return { order: res.body.data, product };
}

const stock = async (id: string) =>
  (await prisma.product.findUniqueOrThrow({ where: { id } })).stockQuantity;

describe('my orders', () => {
  it('lists and shows only my own orders', async () => {
    const me = await customerAuth(app);
    const other = await customerAuth(app);
    const { order: mine } = await order({ header: me.header });
    await order({ header: other.header });
    await order(); // a guest order

    const list = await request(app).get('/api/v1/orders').set('Authorization', me.header);
    expect(list.status).toBe(200);
    expect(list.body.meta.total).toBe(1);
    expect(list.body.data[0]).toMatchObject({
      orderNumber: mine.orderNumber,
      itemCount: 2,
      total: 2300,
      status: 'PENDING',
    });

    const lower = mine.orderNumber.toLowerCase();
    const detail = await request(app)
      .get(`/api/v1/orders/${lower}`)
      .set('Authorization', me.header);
    expect(detail.body.data).toMatchObject({ orderNumber: mine.orderNumber, canCancel: true });
    expect(
      (
        await request(app)
          .get(`/api/v1/orders/${mine.orderNumber}`)
          .set('Authorization', other.header)
      ).status,
    ).toBe(404);
    expect((await request(app).get('/api/v1/orders')).status).toBe(401);
    expect(
      (await request(app).get('/api/v1/orders/not-a-number').set('Authorization', me.header))
        .status,
    ).toBe(400);
  });

  it('cancels an early, unpaid order: stock and coupon use come back once', async () => {
    const me = await customerAuth(app);
    await createCoupon({ code: 'ONCE', value: 10, usageLimit: 1 });
    const { order: placed, product } = await order({
      header: me.header,
      quantity: 3,
      coupon: 'ONCE',
    });
    expect(await stock(product.id)).toBe(7);

    const url = `/api/v1/orders/${placed.orderNumber}/cancel`;
    const res = await request(app)
      .post(url)
      .set('Authorization', me.header)
      .send({ reason: 'Ordered twice' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'CANCELLED', canCancel: false });
    expect(res.body.data.timeline.at(-1).note).toBe('Cancelled by customer: Ordered twice');
    expect(await stock(product.id)).toBe(10);
    expect((await prisma.coupon.findUniqueOrThrow({ where: { code: 'ONCE' } })).usedCount).toBe(0);
    expect(await prisma.couponRedemption.count()).toBe(0);
    expect(await prisma.inventoryTransaction.count({ where: { type: 'ORDER_CANCELLED' } })).toBe(1);
    expect(testOutbox.at(-1)?.subject).toContain('cancelled');

    // A second cancel changes nothing.
    expect((await request(app).post(url).set('Authorization', me.header).send({})).status).toBe(
      409,
    );
    expect(await stock(product.id)).toBe(10);
  });

  it('refuses to cancel once the order is paid or being prepared', async () => {
    const me = await customerAuth(app);
    const admin = await staffAuth(app, 'ORDER_MANAGER');
    const { order: paid } = await order({ header: me.header });
    await request(app)
      .patch(`/api/v1/admin/orders/${paid.id}/payment`)
      .set('Authorization', admin.header)
      .send({ paymentStatus: 'PAID' });
    const r1 = await request(app)
      .post(`/api/v1/orders/${paid.orderNumber}/cancel`)
      .set('Authorization', me.header)
      .send({});
    expect(r1.status).toBe(409);
    expect(r1.body.error.message).toContain('paid');

    const { order: busy } = await order({ header: me.header });
    for (const status of ['CONFIRMED', 'PROCESSING']) {
      await request(app)
        .patch(`/api/v1/admin/orders/${busy.id}/status`)
        .set('Authorization', admin.header)
        .send({ status });
    }
    const r2 = await request(app)
      .post(`/api/v1/orders/${busy.orderNumber}/cancel`)
      .set('Authorization', me.header)
      .send({});
    expect(r2.status).toBe(409);
  });
});

describe('order tracking', () => {
  it('finds an order by number and phone, in any format', async () => {
    const { order: placed } = await order();
    const ok = await request(app)
      .get('/api/v1/orders/track')
      .query({ number: placed.orderNumber.toLowerCase(), phone: '+254 711 222 333' });
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({ orderNumber: placed.orderNumber, canCancel: false });

    const wrong = await request(app)
      .get('/api/v1/orders/track')
      .query({ number: placed.orderNumber, phone: '0799999999' });
    expect(wrong.status).toBe(404);
  });

  it('is rate limited', async () => {
    const limited = makeApp({ rateLimits: true });
    let last = 0;
    for (let i = 0; i < 21; i++) {
      last = (
        await request(limited)
          .get('/api/v1/orders/track')
          .query({ number: 'CAN-2612-00001', phone: '0711222333' })
      ).status;
    }
    expect(last).toBe(429);
  });
});

describe('admin orders', () => {
  it('walks a delivery order through its lifecycle and tells the customer', async () => {
    const me = await customerAuth(app);
    const admin = await staffAuth(app, 'ORDER_MANAGER');
    const { order: placed } = await order({ header: me.header });
    const move = (status: string, note?: string) =>
      request(app)
        .patch(`/api/v1/admin/orders/${placed.id}/status`)
        .set('Authorization', admin.header)
        .send({ status, note });

    const skip = await move('SHIPPED');
    expect(skip.status).toBe(409);
    expect(skip.body.error.details[0].message).toBe('Allowed: CONFIRMED, CANCELLED');

    expect((await move('CONFIRMED')).body.data.nextStatuses).toEqual(['PROCESSING', 'CANCELLED']);
    await move('PROCESSING');
    await move('READY_FOR_DISPATCH');
    await prisma.delivery.update({
      where: { orderId: placed.id },
      data: { trackingReference: 'G4S-12345' },
    });
    const shipped = await move('SHIPPED', 'Rider: John, arriving 2pm');
    expect(shipped.body.data).toMatchObject({
      status: 'SHIPPED',
      delivery: { status: 'DISPATCHED', trackingReference: 'G4S-12345' },
    });
    expect(testOutbox.at(-1)?.text).toContain('Rider: John, arriving 2pm');
    expect(testOutbox.at(-1)?.text).toContain('G4S-12345');
    const delivered = await move('DELIVERED');
    expect(delivered.body.data).toMatchObject({
      status: 'DELIVERED',
      deliveredAt: expect.any(String),
      delivery: { status: 'DELIVERED' },
      nextStatuses: ['REFUNDED'],
    });
    expect(delivered.body.data.timeline).toHaveLength(6);
    expect(delivered.body.data.timeline[1].changedBy.id).toBe(admin.user.id);

    // Refunding needs a payment first.
    expect((await move('REFUNDED')).status).toBe(409);

    const notes = await prisma.notification.findMany({
      where: { userId: me.user.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(notes.map((n) => n.title.split(': ')[1])).toEqual([
      'confirmed',
      'ready',
      'on the way',
      'delivered',
    ]);
    expect(await prisma.auditLog.count({ where: { action: 'order.status' } })).toBe(5);
  });

  it('collects a pickup order without shipping it', async () => {
    const admin = await staffAuth(app, 'ORDER_MANAGER');
    const { order: placed } = await order({ pickup: true });
    expect(placed).toMatchObject({
      deliveryMethod: 'PICKUP',
      deliveryFee: 0,
      deliveryAddress: null,
    });
    for (const status of ['CONFIRMED', 'PROCESSING']) {
      await request(app)
        .patch(`/api/v1/admin/orders/${placed.id}/status`)
        .set('Authorization', admin.header)
        .send({ status });
    }
    const ready = await request(app)
      .patch(`/api/v1/admin/orders/${placed.id}/status`)
      .set('Authorization', admin.header)
      .send({ status: 'READY_FOR_DISPATCH' });
    expect(ready.body.data.nextStatuses).toEqual(['DELIVERED', 'CANCELLED']);
    expect(testOutbox.at(-1)?.text).toContain('ready for collection');
  });

  it('records payments and refunds with the right rules', async () => {
    const admin = await staffAuth(app, 'ADMIN');
    const { order: placed, product } = await order({ quantity: 4 });
    const pay = (paymentStatus: string, reference?: string) =>
      request(app)
        .patch(`/api/v1/admin/orders/${placed.id}/payment`)
        .set('Authorization', admin.header)
        .send({ paymentStatus, reference });
    const move = (status: string) =>
      request(app)
        .patch(`/api/v1/admin/orders/${placed.id}/status`)
        .set('Authorization', admin.header)
        .send({ status });

    expect((await pay('REFUNDED')).status).toBe(409);
    const paid = await pay('PAID', 'QK12ABC34D');
    expect(paid.body.data).toMatchObject({
      paymentStatus: 'PAID',
      paymentReference: 'QK12ABC34D',
      paidAt: expect.any(String),
    });
    expect((await pay('PAID')).status).toBe(409);
    expect((await pay('UNPAID')).body.data).toMatchObject({
      paymentStatus: 'UNPAID',
      paidAt: null,
    });
    await pay('PAID', 'QK12ABC34D');

    // Returned after delivery: REFUNDED status refunds the payment and restocks.
    for (const s of ['CONFIRMED', 'PROCESSING', 'READY_FOR_DISPATCH', 'SHIPPED', 'DELIVERED']) {
      await move(s);
    }
    expect(await stock(product.id)).toBe(6);
    const refunded = await move('REFUNDED');
    expect(refunded.body.data).toMatchObject({
      status: 'REFUNDED',
      paymentStatus: 'REFUNDED',
      nextStatuses: [],
    });
    expect(await stock(product.id)).toBe(10);
    expect(await prisma.inventoryTransaction.count({ where: { type: 'RETURN' } })).toBe(1);
    expect((await pay('PAID')).status).toBe(409);
    expect(await prisma.auditLog.count({ where: { action: 'order.mark_paid' } })).toBe(2);

    // A paid order that is cancelled is refunded through the payment endpoint.
    const { order: other } = await order();
    await request(app)
      .patch(`/api/v1/admin/orders/${other.id}/payment`)
      .set('Authorization', admin.header)
      .send({ paymentStatus: 'PAID' });
    await request(app)
      .patch(`/api/v1/admin/orders/${other.id}/status`)
      .set('Authorization', admin.header)
      .send({ status: 'CANCELLED' });
    const back = await request(app)
      .patch(`/api/v1/admin/orders/${other.id}/payment`)
      .set('Authorization', admin.header)
      .send({ paymentStatus: 'REFUNDED' });
    expect(back.body.data).toMatchObject({ status: 'CANCELLED', paymentStatus: 'REFUNDED' });
  });

  it('cancelling returns stock exactly once, even when two staff click at once', async () => {
    const admin = await staffAuth(app, 'ORDER_MANAGER');
    const { order: placed, product } = await order({ quantity: 5 });
    const cancel = () =>
      request(app)
        .patch(`/api/v1/admin/orders/${placed.id}/status`)
        .set('Authorization', admin.header)
        .send({ status: 'CANCELLED' });
    const results = await Promise.all([cancel(), cancel()]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await stock(product.id)).toBe(10);
  });

  it('lists, filters, searches and counts orders', async () => {
    await createSettings({ paymentInstructions: 'Pay on delivery' });
    const admin = await staffAuth(app, 'INVENTORY_MANAGER'); // read-only role
    const me = await customerAuth(app);
    const { order: a } = await order({ header: me.header });
    const { order: b } = await order({ pickup: true });
    await prisma.order.update({ where: { id: b.id }, data: { status: 'CONFIRMED' } });

    const get = (query: Record<string, string>) =>
      request(app).get('/api/v1/admin/orders').set('Authorization', admin.header).query(query);
    const all = await get({});
    expect(all.body.meta.total).toBe(2);
    expect(all.body.data[0]).toMatchObject({
      orderNumber: b.orderNumber,
      isGuest: true,
      deliveryMethod: 'PICKUP',
    });
    expect(all.body.data[1]).toMatchObject({ zoneName: expect.any(String), isGuest: false });

    expect((await get({ status: 'PENDING,CANCELLED' })).body.data).toHaveLength(1);
    expect((await get({ q: a.orderNumber.slice(-5) })).body.meta.total).toBe(1);
    expect((await get({ q: '0711 222' })).body.meta.total).toBe(2);
    expect((await get({ guest: 'true' })).body.data[0].orderNumber).toBe(b.orderNumber);
    expect((await get({ sort: 'total_desc' })).body.data[0].orderNumber).toBe(a.orderNumber);
    expect((await get({ from: '2099-01-01' })).body.meta.total).toBe(0);

    const counts = await request(app)
      .get('/api/v1/admin/orders/counts')
      .set('Authorization', admin.header);
    expect(counts.body.data).toEqual({
      byStatus: { PENDING: 1, CONFIRMED: 1 },
      total: 2,
      unpaidDelivered: 0,
    });

    const one = await request(app)
      .get(`/api/v1/admin/orders/${a.id}`)
      .set('Authorization', admin.header);
    expect(one.body.data).toMatchObject({
      userId: me.user.id,
      adminNotes: null,
      paymentInstructions: 'Pay on delivery',
    });

    // Read-only staff cannot change orders; customers cannot reach the admin.
    const write = await request(app)
      .patch(`/api/v1/admin/orders/${a.id}/status`)
      .set('Authorization', admin.header)
      .send({ status: 'CONFIRMED' });
    expect(write.status).toBe(403);
    expect(
      (await request(app).get('/api/v1/admin/orders').set('Authorization', me.header)).status,
    ).toBe(401);
  });

  it('keeps internal notes out of the customer view', async () => {
    const admin = await staffAuth(app, 'ORDER_MANAGER');
    const me = await customerAuth(app);
    const { order: placed } = await order({ header: me.header });
    const res = await request(app)
      .patch(`/api/v1/admin/orders/${placed.id}/notes`)
      .set('Authorization', admin.header)
      .send({ adminNotes: 'Customer prefers morning delivery' });
    expect(res.body.data.adminNotes).toBe('Customer prefers morning delivery');
    const mine = await request(app)
      .get(`/api/v1/orders/${placed.orderNumber}`)
      .set('Authorization', me.header);
    expect(JSON.stringify(mine.body)).not.toContain('morning delivery');
    expect(await prisma.auditLog.count({ where: { action: 'order.notes' } })).toBe(1);
    const bad = await request(app)
      .patch(`/api/v1/admin/orders/${placed.id}/notes`)
      .set('Authorization', admin.header)
      .send({ adminNotes: 'x', status: 'PAID' });
    expect(bad.status).toBe(400);
  });
});
