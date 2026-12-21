import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetDb } from '../../../tests/helpers/db.ts';
import { createCategory, createCoupon, createProduct } from '../../../tests/helpers/factories.ts';
import { customerAuth, makeApp, staffAuth } from '../../../tests/helpers/http.ts';
import { prisma } from '../../lib/prisma.ts';
import { pruneExpiredCarts } from './cart.service.ts';

const app = makeApp();
beforeEach(resetDb);

type Auth = { token?: string | null; header?: string };
const call = (method: 'get' | 'post' | 'patch' | 'delete', path: string, auth: Auth = {}) => {
  let req = request(app)[method](`/api/v1/cart${path}`);
  if (auth.token) req = req.set('x-cart-token', auth.token);
  if (auth.header) req = req.set('Authorization', auth.header);
  return req;
};
const add = (productId: string, quantity: number, auth: Auth = {}) =>
  call('post', '/items', auth).send({ productId, quantity });

describe('guest cart', () => {
  it('is created on the first add and found again with its token', async () => {
    const product = await createProduct({ price: 1500, stockQuantity: 10 });
    const empty = await call('get', '');
    expect(empty.status).toBe(200);
    expect(empty.headers['cache-control']).toBe('no-store');
    expect(empty.body.data).toMatchObject({
      cartToken: null,
      items: [],
      subtotal: 0,
      canCheckout: false,
    });
    expect(await prisma.cart.count()).toBe(0); // reading never creates a cart

    const first = await add(product.id, 2);
    expect(first.status).toBe(200);
    const token = first.body.data.cartToken as string;
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect((await prisma.cart.findFirstOrThrow()).guestToken).not.toBe(token); // stored hashed

    const again = await add(product.id, 1, { token });
    expect(again.body.data).toMatchObject({
      cartToken: token,
      itemCount: 3,
      subtotal: 4500,
      canCheckout: true,
    });
    expect(again.body.data.items[0]).toMatchObject({
      productId: product.id,
      quantity: 3,
      lineTotal: 4500,
    });

    // An unknown or malformed token starts a fresh cart.
    const other = await add(product.id, 1, { token: 'x'.repeat(43) });
    expect(other.body.data.cartToken).not.toBe(token);
    expect((await call('get', '', { token: 'not-a-token' })).body.data.items).toEqual([]);
  });

  it('shows live prices, including sales that start or end', async () => {
    const product = await createProduct({ price: 3000, discountPrice: 2400, stockQuantity: 5 });
    const token = (await add(product.id, 2)).body.data.cartToken as string;
    const onSale = (await call('get', '', { token })).body.data;
    expect(onSale.items[0]).toMatchObject({
      unitPrice: 2400,
      originalUnitPrice: 3000,
      onSale: true,
    });
    expect(onSale.subtotal).toBe(4800);

    await prisma.product.update({
      where: { id: product.id },
      data: { discountEndsAt: new Date(Date.now() - 1000) },
    });
    const ended = (await call('get', '', { token })).body.data;
    expect(ended.items[0]).toMatchObject({ unitPrice: 3000, onSale: false });
    expect(ended.subtotal).toBe(6000);
  });
});

describe('quantities and availability', () => {
  it('checks stock, the per-line limit and that the product is for sale', async () => {
    const product = await createProduct({ stockQuantity: 3 });
    const res = await add(product.id, 4);
    expect(res.status).toBe(409);
    expect(res.body.error.message).toContain('Only 3');
    expect(await prisma.cart.count()).toBe(0); // the failed first add left nothing behind

    const token = (await add(product.id, 2)).body.data.cartToken as string;
    expect((await add(product.id, 2, { token })).status).toBe(409);
    expect((await add(product.id, 100, { token })).status).toBe(400);

    const draft = await createProduct({ status: 'DRAFT' });
    expect((await add(draft.id, 1, { token })).status).toBe(404);
    const hidden = await createProduct({
      categoryId: (await createCategory({ status: 'INACTIVE' })).id,
    });
    expect((await add(hidden.id, 1, { token })).status).toBe(404);
    const empty = await createProduct({ stockQuantity: 0 });
    expect((await add(empty.id, 1, { token })).body.error.message).toContain('out of stock');
  });

  it('flags lines that can no longer be bought and blocks checkout', async () => {
    const short = await createProduct({ name: 'Short', price: 100, stockQuantity: 5 });
    const gone = await createProduct({ name: 'Gone', price: 200, stockQuantity: 5 });
    const hidden = await createProduct({ name: 'Hidden', price: 300, stockQuantity: 5 });
    const fine = await createProduct({ name: 'Fine', price: 400, stockQuantity: 5 });
    let token = (await add(short.id, 4)).body.data.cartToken as string;
    for (const p of [gone, hidden, fine]) await add(p.id, 1, { token });

    await prisma.product.update({ where: { id: short.id }, data: { stockQuantity: 2 } });
    await prisma.product.update({ where: { id: gone.id }, data: { stockQuantity: 0 } });
    await prisma.product.update({ where: { id: hidden.id }, data: { status: 'INACTIVE' } });

    const cart = (await call('get', '', { token })).body.data;
    const issues = Object.fromEntries(
      cart.items.map((i: { name: string; issue: string | null; maxQuantity: number }) => [
        i.name,
        [i.issue, i.maxQuantity],
      ]),
    );
    expect(issues).toEqual({
      Short: ['INSUFFICIENT_STOCK', 2],
      Gone: ['OUT_OF_STOCK', 0],
      Hidden: ['UNAVAILABLE', 0],
      Fine: [null, 5],
    });
    expect(cart).toMatchObject({ subtotal: 400, canCheckout: false });

    // Lowering a short line is always allowed; raising it is checked.
    const fixed = await call('patch', `/items/${short.id}`, { token }).send({ quantity: 2 });
    expect(fixed.status).toBe(200);
    expect(
      (await call('patch', `/items/${short.id}`, { token }).send({ quantity: 3 })).status,
    ).toBe(409);
    await call('delete', `/items/${gone.id}`, { token });
    const final = (await call('delete', `/items/${hidden.id}`, { token })).body.data;
    expect(final).toMatchObject({ subtotal: 600, canCheckout: true, itemCount: 3 });

    token = final.cartToken;
    expect((await call('patch', `/items/${gone.id}`, { token }).send({ quantity: 1 })).status).toBe(
      404,
    );
    expect((await call('patch', `/items/${fine.id}`, { token }).send({ quantity: 0 })).status).toBe(
      400,
    );
    const cleared = (await call('delete', '', { token })).body.data;
    expect(cleared).toMatchObject({ items: [], subtotal: 0 });
  });

  it('serialises simultaneous adds so stock is never over-reserved in one cart', async () => {
    const { header } = await customerAuth(app);
    const product = await createProduct({ stockQuantity: 5 });
    const results = await Promise.all([1, 2, 3].map(() => add(product.id, 2, { header })));
    expect(results.map((r) => r.status).sort()).toEqual([200, 200, 409]);
    const cart = (await call('get', '', { header })).body.data;
    expect(cart.items[0].quantity).toBe(4);
    expect(await prisma.cart.count()).toBe(1);
  });
});

describe('signed-in cart', () => {
  it('merges the guest cart on sign-in: larger quantity wins, own coupon kept', async () => {
    const a = await createProduct({ price: 1000, stockQuantity: 10 });
    const b = await createProduct({ price: 500, stockQuantity: 10 });
    await createCoupon({ code: 'OWN5', value: 5 });
    const guestCoupon = await createCoupon({ code: 'GUEST10', value: 10 });

    const token = (await add(a.id, 2)).body.data.cartToken as string;
    await add(b.id, 1, { token });
    await call('post', '/coupon', { token }).send({ code: guestCoupon.code });

    const { header, user } = await customerAuth(app);
    await add(a.id, 3, { header });
    await call('post', '/coupon', { header }).send({ code: 'own5' });

    const merged = (await call('get', '', { header, token })).body.data;
    expect(merged.cartToken).toBeNull();
    expect(
      merged.items.map((i: { productId: string; quantity: number }) => [i.productId, i.quantity]),
    ).toEqual([
      [a.id, 3],
      [b.id, 1],
    ]);
    expect(merged.coupon).toMatchObject({ code: 'OWN5', valid: true, discount: 175 });
    expect(await prisma.cart.count()).toBe(1);
    expect((await prisma.cart.findFirstOrThrow()).userId).toBe(user.id);

    // The old guest token now finds nothing.
    expect((await call('get', '', { token })).body.data.items).toEqual([]);
  });

  it('takes over the guest coupon when the customer has none', async () => {
    const p = await createProduct({ price: 2000 });
    const coupon = await createCoupon({ code: 'TAKEOVER', type: 'FIXED_AMOUNT', value: 300 });
    const token = (await add(p.id, 1)).body.data.cartToken as string;
    await call('post', '/coupon', { token }).send({ code: coupon.code });
    const { header } = await customerAuth(app);
    const cart = (await call('get', '', { header, token })).body.data;
    expect(cart).toMatchObject({ subtotal: 2000, discountTotal: 300, total: 1700 });
  });

  it('refuses admin-app tokens', async () => {
    const { header } = await staffAuth(app);
    expect((await call('get', '', { header })).status).toBe(401);
  });
});

describe('coupons and free delivery', () => {
  it('applies a valid coupon and keeps it, marked invalid, when the cart changes', async () => {
    const p = await createProduct({ price: 2500, stockQuantity: 10 });
    await createCoupon({ code: 'BIG5000', type: 'FIXED_AMOUNT', value: 500, minSubtotal: 5000 });
    const token = (await add(p.id, 1)).body.data.cartToken as string;

    const tooSmall = await call('post', '/coupon', { token }).send({ code: 'big5000' });
    expect(tooSmall.status).toBe(400);
    expect(tooSmall.body.error.message).toBe('Spend at least KSh 5,000 to use this coupon');
    expect((await call('post', '/coupon', { token }).send({ code: 'NOPE99' })).status).toBe(400);

    await add(p.id, 1, { token });
    const applied = (await call('post', '/coupon', { token }).send({ code: 'big5000' })).body.data;
    expect(applied).toMatchObject({ subtotal: 5000, discountTotal: 500, total: 4500 });

    const lowered = (await call('patch', `/items/${p.id}`, { token }).send({ quantity: 1 })).body
      .data;
    expect(lowered.coupon).toMatchObject({ code: 'BIG5000', valid: false, discount: 0 });
    expect(lowered.coupon.message).toContain('Spend at least');
    expect(lowered.total).toBe(2500);

    const removed = (await call('delete', '/coupon', { token })).body.data;
    expect(removed.coupon).toBeNull();
  });

  it('asks guests to sign in for once-per-customer coupons', async () => {
    const p = await createProduct();
    await createCoupon({ code: 'ONCE', perCustomerLimit: 1 });
    const token = (await add(p.id, 1)).body.data.cartToken as string;
    const res = await call('post', '/coupon', { token }).send({ code: 'ONCE' });
    expect(res.body.error.message).toBe('Sign in to use this coupon');
    const { header } = await customerAuth(app);
    await add(p.id, 1, { header });
    expect((await call('post', '/coupon', { header }).send({ code: 'ONCE' })).status).toBe(200);
  });

  it('shows how much more to spend for free delivery', async () => {
    await prisma.storeSetting.create({
      data: { id: 'default', storeName: 'Test', freeDeliveryThreshold: 5000 },
    });
    const p = await createProduct({ price: 1500, stockQuantity: 10 });
    const token = (await add(p.id, 2)).body.data.cartToken as string;
    expect((await call('get', '', { token })).body.data).toMatchObject({
      freeDelivery: false,
      freeDeliveryThreshold: 5000,
      amountToFreeDelivery: 2000,
    });
    const reached = (await add(p.id, 2, { token })).body.data;
    expect(reached).toMatchObject({ freeDelivery: true, amountToFreeDelivery: null });

    await createCoupon({ code: 'SHIPFREE', type: 'FREE_DELIVERY', value: 0 });
    await call('patch', `/items/${p.id}`, { token }).send({ quantity: 1 });
    const coupon = (await call('post', '/coupon', { token }).send({ code: 'SHIPFREE' })).body.data;
    expect(coupon).toMatchObject({ subtotal: 1500, freeDelivery: true, discountTotal: 0 });
  });

  it('rate limits coupon guessing', async () => {
    const limited = makeApp({ rateLimits: true });
    const p = await createProduct();
    const token = (
      await request(limited).post('/api/v1/cart/items').send({ productId: p.id, quantity: 1 })
    ).body.data.cartToken as string;
    let last = 0;
    for (let i = 0; i < 21; i++) {
      last = (
        await request(limited)
          .post('/api/v1/cart/coupon')
          .set('x-cart-token', token)
          .send({ code: `GUESS${i}` })
      ).status;
    }
    expect(last).toBe(429);
  });
});

it('prunes guest carts that expired, never customer carts', async () => {
  const p = await createProduct();
  const token = (await add(p.id, 1)).body.data.cartToken as string;
  const { header } = await customerAuth(app);
  await add(p.id, 1, { header });
  await prisma.cart.updateMany({
    where: { userId: null },
    data: { expiresAt: new Date(Date.now() - 1000) },
  });
  expect((await call('get', '', { token })).body.data.items).toEqual([]); // expired = gone for the shopper
  expect(await pruneExpiredCarts()).toBe(1);
  expect(await prisma.cart.count()).toBe(1);
});
