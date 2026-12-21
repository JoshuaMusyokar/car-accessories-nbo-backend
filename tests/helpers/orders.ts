import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import request from 'supertest';
import { prisma } from '../../src/lib/prisma.ts';
import { createProduct, createZone } from './factories.ts';

export const testAddress = {
  recipientName: 'Achieng Test',
  phone: '0711 222 333',
  county: 'Nairobi',
  town: 'Westlands',
};
export const testContact = {
  fullName: 'Achieng Test',
  email: 'achieng@example.com',
  phone: '0711222333',
};

/**
 * Places an order through the real API: as a customer when `header` is
 * given, else as a guest. Uses (or creates) a zone covering Westlands.
 */
export async function placeTestOrder(
  app: Express,
  opts: { header?: string; quantity?: number; coupon?: string; pickup?: boolean } = {},
) {
  const zone =
    (await prisma.deliveryZone.findFirst({ where: { towns: { has: 'Westlands' } } })) ??
    (await createZone({ towns: ['Westlands'] }));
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
  if (opts.coupon) {
    await auth(request(app).post('/api/v1/cart/coupon')).send({ code: opts.coupon });
  }
  const res = await auth(request(app).post('/api/v1/checkout'))
    .set('Idempotency-Key', randomUUID())
    .send(
      opts.pickup
        ? { deliveryMethod: 'PICKUP', contact: testContact }
        : { address: testAddress, contact: testContact, deliveryZoneId: zone.id },
    );
  if (res.status !== 201) throw new Error(JSON.stringify(res.body));
  return { order: res.body.data, product, zone };
}
