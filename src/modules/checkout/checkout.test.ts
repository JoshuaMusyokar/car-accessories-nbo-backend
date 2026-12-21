import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetDb } from '../../../tests/helpers/db.ts';
import {
  createCoupon,
  createProduct,
  createSettings,
  createStaff,
  createZone,
} from '../../../tests/helpers/factories.ts';
import { customerAuth, makeApp } from '../../../tests/helpers/http.ts';
import { testOutbox } from '../../lib/mailer.ts';
import { prisma } from '../../lib/prisma.ts';

const app = makeApp();
beforeEach(async () => {
  await resetDb();
  testOutbox.length = 0;
});

type Auth = { token?: string | null; header?: string };
const withAuth = (req: request.Test, auth: Auth) => {
  if (auth.token) req = req.set('x-cart-token', auth.token);
  if (auth.header) req = req.set('Authorization', auth.header);
  return req;
};
const addToCart = async (productId: string, quantity: number, auth: Auth = {}) => {
  const res = await withAuth(request(app).post('/api/v1/cart/items'), auth).send({
    productId,
    quantity,
  });
  if (res.status !== 200) throw new Error(JSON.stringify(res.body));
  return (res.body.data.cartToken as string | null) ?? auth.token ?? null;
};
const quote = (body: object, auth: Auth = {}) =>
  withAuth(request(app).post('/api/v1/checkout/quote'), auth).send(body);
const place = (body: object, auth: Auth = {}, key: string | null = randomUUID()) => {
  let req = withAuth(request(app).post('/api/v1/checkout'), auth);
  if (key) req = req.set('Idempotency-Key', key);
  return req.send(body);
};

const address = {
  recipientName: 'Otieno Test',
  phone: '0722 000 111',
  county: 'Nairobi',
  town: 'Kilimani',
  street: 'Argwings Kodhek Rd',
};
const contact = { fullName: 'Otieno Test', email: 'otieno@example.com', phone: '0722000111' };

describe('checkout options and quote', () => {
  it('lists active zones and store rules in one call', async () => {
    await createSettings({ paymentInstructions: 'Pay on delivery (cash or M-Pesa).' });
    await createZone({ name: 'Nairobi CBD', fee: 200 });
    await createZone({ name: 'Closed', isActive: false });
    const res = await request(app).get('/api/v1/checkout/options');
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      allowGuestCheckout: true,
      pickupEnabled: true,
      paymentInstructions: 'Pay on delivery (cash or M-Pesa).',
      zones: [{ name: 'Nairobi CBD', fee: 200 }],
    });
  });

  it('adds the zone fee, applies free-delivery thresholds and lists problems', async () => {
    const zone = await createZone({ fee: 350, freeDeliveryThreshold: 5000 });
    const p = await createProduct({ price: 1200, stockQuantity: 10 });
    const token = await addToCart(p.id, 2);

    const noZone = await quote({}, { token });
    expect(noZone.body.data).toMatchObject({
      subtotal: 2400,
      deliveryFee: null,
      canPlaceOrder: false,
      problems: [{ path: 'deliveryZoneId' }],
    });

    const priced = await quote({ deliveryZoneId: zone.id }, { token });
    expect(priced.body.data).toMatchObject({ deliveryFee: 350, total: 2750, canPlaceOrder: true });

    await addToCart(p.id, 3, { token }); // 6000 ≥ zone threshold
    const free = await quote({ deliveryZoneId: zone.id }, { token });
    expect(free.body.data).toMatchObject({ subtotal: 6000, deliveryFee: 0, total: 6000 });

    const pickup = await quote({ deliveryMethod: 'PICKUP' }, { token });
    expect(pickup.body.data).toMatchObject({ deliveryFee: 0, deliveryZone: null });

    await prisma.product.update({ where: { id: p.id }, data: { stockQuantity: 2 } });
    const short = await quote({ deliveryZoneId: zone.id }, { token });
    expect(short.body.data.canPlaceOrder).toBe(false);
    expect(short.body.data.problems[0].message).toBe(`Only 2 of ${p.name} available`);
  });
});

describe('placing an order', () => {
  it('places a guest order atomically and replays it for the same Idempotency-Key', async () => {
    await createSettings({
      orderAlertEmail: 'orders@example.com',
      paymentInstructions: 'Pay on delivery',
    });
    const orderStaff = await createStaff('ORDER_MANAGER');
    const stockStaff = await createStaff('INVENTORY_MANAGER');
    const zone = await createZone({ name: 'Kilimani', towns: ['Kilimani'], fee: 300 });
    const a = await createProduct({ price: 2000, discountPrice: 1500, stockQuantity: 5 });
    const b = await createProduct({ price: 999.5, stockQuantity: 6, lowStockThreshold: 5 });
    const coupon = await createCoupon({ code: 'KARIBU10', value: 10 });
    const token = await addToCart(a.id, 2);
    await addToCart(b.id, 1, { token });
    await withAuth(request(app).post('/api/v1/cart/coupon'), { token }).send({ code: 'karibu10' });

    const key = randomUUID();
    const body = { address, contact, customerNotes: 'Call on arrival', expectedTotal: 3899.55 };
    const res = await place(body, { token }, key);
    expect(res.status).toBe(201);
    const order = res.body.data;
    // 2 × 1500 + 999.50 = 3999.50; 10% off = 399.95; + 300 delivery.
    expect(order).toMatchObject({
      orderNumber: expect.stringMatching(/^CAN-\d{4}-00001$/),
      status: 'PENDING',
      paymentStatus: 'UNPAID',
      subtotal: 3999.5,
      discountTotal: 399.95,
      deliveryFee: 300,
      total: 3899.55,
      couponCode: 'KARIBU10',
      itemCount: 3,
      deliveryMethod: 'DELIVERY',
      deliveryAddress: { town: 'Kilimani', phone: '254722000111', area: null },
      delivery: { status: 'PENDING', zoneName: 'Kilimani' },
      customer: { name: 'Otieno Test', email: 'otieno@example.com', phone: '254722000111' },
      timeline: [{ status: 'PENDING', note: 'Order placed' }],
      canCancel: false, // guests cannot cancel online
      paymentInstructions: 'Pay on delivery',
    });
    expect(order.items[0]).toMatchObject({ unitPrice: 1500, quantity: 2, subtotal: 3000 });
    expect(order).not.toHaveProperty('adminNotes');

    // Stock taken with ledger rows; best-seller counts up; low-stock alert for b (6 → 5).
    const [pa, pb] = await Promise.all([
      prisma.product.findUniqueOrThrow({ where: { id: a.id } }),
      prisma.product.findUniqueOrThrow({ where: { id: b.id } }),
    ]);
    expect([pa.stockQuantity, pa.soldCount, pb.stockQuantity]).toEqual([3, 2, 5]);
    expect(await prisma.inventoryTransaction.count({ where: { type: 'SALE' } })).toBe(2);
    expect(
      await prisma.notification.count({ where: { type: 'LOW_STOCK', userId: stockStaff.id } }),
    ).toBe(1);

    // Coupon use recorded, cart emptied, staff and customer told.
    expect((await prisma.coupon.findUniqueOrThrow({ where: { id: coupon.id } })).usedCount).toBe(1);
    expect(await prisma.couponRedemption.count()).toBe(1);
    const cart = await withAuth(request(app).get('/api/v1/cart'), { token });
    expect(cart.body.data).toMatchObject({ items: [], coupon: null });
    expect(
      await prisma.notification.findFirst({ where: { userId: orderStaff.id, type: 'NEW_ORDER' } }),
    ).toMatchObject({ title: `New order ${order.orderNumber}` });
    expect(testOutbox.map((m) => m.to).sort()).toEqual([
      'orders@example.com',
      'otieno@example.com',
    ]);
    expect(testOutbox.find((m) => m.to === 'otieno@example.com')!.text).toContain(
      '/track-order?number=',
    );

    // A retry (dropped connection) gets the same order, not a second one.
    const retry = await place(body, { token }, key);
    expect(retry.status).toBe(200);
    expect(retry.body.data.orderNumber).toBe(order.orderNumber);
    expect(await prisma.order.count()).toBe(1);
    expect(testOutbox).toHaveLength(2);
    expect(zone.id).toBeTruthy();
  });

  it('refuses incomplete or stale requests', async () => {
    await createZone({ towns: ['Kilimani'] });
    const p = await createProduct({ price: 1000, stockQuantity: 5 });

    expect((await place({ address, contact })).status).toBe(400); // no cart
    const token = await addToCart(p.id, 2);

    const noKey = await place({ address, contact }, { token }, null);
    expect(noKey.status).toBe(400);
    expect(noKey.body.error.details[0].path).toBe('Idempotency-Key');

    const noContact = await place({ address }, { token });
    expect(noContact.status).toBe(400);
    expect(noContact.body.error.details.map((d: { path: string }) => d.path)).toContain(
      'contact.email',
    );

    expect((await place({ contact }, { token })).status).toBe(400); // no address

    const nowhere = await place(
      { contact, address: { ...address, town: 'Lodwar', county: 'Turkana' } },
      { token },
    );
    expect(nowhere.status).toBe(400);
    expect(nowhere.body.error.details[0].path).toBe('deliveryZoneId');

    const changed = await place({ address, contact, expectedTotal: 2000 }, { token });
    expect(changed.status).toBe(409);
    expect(changed.body.error.message).toContain('KSh 2,300');

    await prisma.product.update({ where: { id: p.id }, data: { stockQuantity: 1 } });
    const short = await place({ address, contact }, { token });
    expect(short.status).toBe(409);
    expect(short.body.error.details[0].path).toBe(`items.${p.id}`);
    expect(await prisma.order.count()).toBe(0);
  });

  it('respects guest-checkout and pickup settings', async () => {
    await createSettings({ allowGuestCheckout: false, pickupEnabled: false });
    const p = await createProduct();
    const token = await addToCart(p.id, 1);
    expect((await place({ deliveryMethod: 'PICKUP', contact }, { token })).status).toBe(401);
    const quoted = await quote({ deliveryMethod: 'PICKUP' }, { token });
    expect(quoted.status).toBe(400); // pickup off

    const { header } = await customerAuth(app);
    await addToCart(p.id, 1, { header });
    const pickup = await place({ deliveryMethod: 'PICKUP' }, { header });
    expect(pickup.status).toBe(400);
    expect(pickup.body.error.details[0].path).toBe('deliveryMethod');
  });

  it('lets a customer use a saved address, defaults contact details and saves a new address', async () => {
    const zone = await createZone({ towns: ['Kilimani', 'Karen'], fee: 250 });
    const p = await createProduct({ price: 800, stockQuantity: 9 });
    const { header, user } = await customerAuth(app);
    const saved = await request(app)
      .post('/api/v1/account/addresses')
      .set('Authorization', header)
      .send(address);

    await addToCart(p.id, 1, { header });
    const first = await place({ addressId: saved.body.data.id }, { header });
    expect(first.status).toBe(201);
    expect(first.body.data).toMatchObject({
      total: 1050,
      canCancel: true,
      customer: { name: user.fullName, email: user.email, phone: '254722000111' },
      delivery: { zoneName: zone.name },
    });
    expect((await prisma.order.findFirstOrThrow()).userId).toBe(user.id);

    await addToCart(p.id, 1, { header });
    const second = await place(
      {
        address: { ...address, town: 'Karen' },
        saveAddress: true,
        contact: { phone: '0733 111 222' },
      },
      { header },
    );
    expect(second.status).toBe(201);
    expect(second.body.data.customer.phone).toBe('254733111222');
    expect(await prisma.address.count({ where: { userId: user.id } })).toBe(2);

    // Someone else's saved address is not theirs to use.
    const other = await customerAuth(app);
    await addToCart(p.id, 1, { header: other.header });
    expect((await place({ addressId: saved.body.data.id }, { header: other.header })).status).toBe(
      404,
    );
    expect(testOutbox.at(-1)?.text).toContain('/account/orders/');
  });

  it('applies free delivery from a coupon and from the store threshold', async () => {
    await createSettings({ freeDeliveryThreshold: 3000 });
    const zone = await createZone({ fee: 400 });
    await createCoupon({ code: 'FREESHIP', type: 'FREE_DELIVERY', value: 0 });
    const p = await createProduct({ price: 1000, stockQuantity: 20 });
    const token = await addToCart(p.id, 1);
    expect((await quote({ deliveryZoneId: zone.id }, { token })).body.data.deliveryFee).toBe(400);
    await withAuth(request(app).post('/api/v1/cart/coupon'), { token }).send({ code: 'FREESHIP' });
    expect((await quote({ deliveryZoneId: zone.id }, { token })).body.data.deliveryFee).toBe(0);
    await withAuth(request(app).delete('/api/v1/cart/coupon'), { token });
    await addToCart(p.id, 2, { token });
    expect((await quote({ deliveryZoneId: zone.id }, { token })).body.data.deliveryFee).toBe(0);
  });
});

describe('checkout under concurrency', () => {
  it('never sells more than the stock', async () => {
    const zone = await createZone();
    const p = await createProduct({ stockQuantity: 5 });
    const tokens = [await addToCart(p.id, 3), await addToCart(p.id, 3), await addToCart(p.id, 3)];
    const results = await Promise.all(
      tokens.map((token) => place({ address, contact, deliveryZoneId: zone.id }, { token })),
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    const product = await prisma.product.findUniqueOrThrow({ where: { id: p.id } });
    expect(product.stockQuantity).toBe(2);
    const numbers = (await prisma.order.findMany()).map((o) => o.orderNumber);
    expect(new Set(numbers).size).toBe(numbers.length);
  });

  it('never uses a coupon past its limit', async () => {
    const zone = await createZone();
    await createCoupon({ code: 'LAST1', value: 10, usageLimit: 1 });
    const p = await createProduct({ stockQuantity: 50 });
    const tokens: string[] = [];
    for (let i = 0; i < 3; i++) {
      const token = (await addToCart(p.id, 1))!;
      await withAuth(request(app).post('/api/v1/cart/coupon'), { token }).send({ code: 'LAST1' });
      tokens.push(token);
    }
    const results = await Promise.all(
      tokens.map((token) => place({ address, contact, deliveryZoneId: zone.id }, { token })),
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect(results.find((r) => r.status === 409)!.body.error.details[0].path).toBe('coupon');
    expect((await prisma.coupon.findUniqueOrThrow({ where: { code: 'LAST1' } })).usedCount).toBe(1);
  });

  it('a double tap with the same key creates one order', async () => {
    const zone = await createZone();
    const p = await createProduct({ stockQuantity: 10 });
    const token = await addToCart(p.id, 2);
    const key = randomUUID();
    const results = await Promise.all([
      place({ address, contact, deliveryZoneId: zone.id }, { token }, key),
      place({ address, contact, deliveryZoneId: zone.id }, { token }, key),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 201]);
    expect(await prisma.order.count()).toBe(1);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: p.id } })).stockQuantity).toBe(8);
  });
});

describe('checkout rate limit', () => {
  it('stops scripted order spam from one IP', async () => {
    const limited = makeApp({ rateLimits: true });
    let last = 0;
    for (let i = 0; i < 31; i++) {
      last = (
        await request(limited)
          .post('/api/v1/checkout')
          .set('Idempotency-Key', randomUUID())
          .send({})
      ).status;
    }
    expect(last).toBe(429);
  });
});
