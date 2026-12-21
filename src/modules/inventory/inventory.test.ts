import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetDb } from '../../../tests/helpers/db.ts';
import { createProduct, createStaff } from '../../../tests/helpers/factories.ts';
import { makeApp, staffAuth } from '../../../tests/helpers/http.ts';
import { prisma } from '../../lib/prisma.ts';
import { crossesLowStock } from './inventory.stock.ts';

const app = makeApp();
beforeEach(resetDb);

const adjust = (header: string, body: object) =>
  request(app).post('/api/v1/admin/inventory/adjustments').set('Authorization', header).send(body);
const stockOf = async (id: string) =>
  (await prisma.product.findUniqueOrThrow({ where: { id } })).stockQuantity;

describe('stock adjustments', () => {
  it('records restocks, returns, damage and stock takes in the ledger', async () => {
    const { header, user } = await staffAuth(app, 'INVENTORY_MANAGER');
    const a = await createProduct({ stockQuantity: 10 });
    const b = await createProduct({ stockQuantity: 10 });
    const c = await createProduct({ stockQuantity: 10 });

    const res = await adjust(header, {
      reason: 'Supplier delivery + stock take',
      items: [
        { productId: a.id, type: 'RESTOCK', quantity: 15 },
        { productId: b.id, type: 'DAMAGE', quantity: 4 },
        { productId: c.id, type: 'ADJUSTMENT', newQuantity: 7 },
      ],
    });
    expect(res.status).toBe(200);
    expect(
      res.body.data.map((r: { before: number; after: number; change: number }) => [
        r.before,
        r.after,
        r.change,
      ]),
    ).toEqual([
      [10, 25, 15],
      [10, 6, -4],
      [10, 7, -3],
    ]);
    expect([await stockOf(a.id), await stockOf(b.id), await stockOf(c.id)]).toEqual([25, 6, 7]);

    const ledger = await request(app)
      .get(`/api/v1/admin/inventory/transactions?productId=${b.id}`)
      .set('Authorization', header);
    expect(ledger.body.data).toEqual([
      expect.objectContaining({
        type: 'DAMAGE',
        quantityChange: -4,
        quantityAfter: 6,
        reason: 'Supplier delivery + stock take',
        createdBy: { id: user.id, fullName: user.fullName },
      }),
    ]);
    expect(await prisma.auditLog.count({ where: { action: 'inventory.adjust' } })).toBe(1);
  });

  it('never lets stock go negative, and fails the whole batch', async () => {
    const { header } = await staffAuth(app);
    const a = await createProduct({ stockQuantity: 5 });
    const b = await createProduct({ stockQuantity: 2 });
    const res = await adjust(header, {
      reason: 'Water damage',
      items: [
        { productId: a.id, type: 'RESTOCK', quantity: 10 },
        { productId: b.id, type: 'DAMAGE', quantity: 3 },
      ],
    });
    expect(res.status).toBe(409);
    expect(res.body.error.message).toContain('only 2 in stock');
    expect([await stockOf(a.id), await stockOf(b.id)]).toEqual([5, 2]);
    expect(await prisma.inventoryTransaction.count()).toBe(0);
  });

  it('validates the request', async () => {
    const { header } = await staffAuth(app);
    const p = await createProduct();
    expect(
      (await adjust(header, { items: [{ productId: p.id, type: 'DAMAGE', quantity: 1 }] })).status,
    ).toBe(400);
    expect(
      (await adjust(header, { items: [{ productId: p.id, type: 'RESTOCK', newQuantity: 4 }] }))
        .status,
    ).toBe(400);
    expect(
      (
        await adjust(header, {
          reason: 'x',
          items: [{ productId: p.id, type: 'SALE', quantity: 1 }],
        })
      ).status,
    ).toBe(400);
    expect(
      (await adjust(header, { items: [{ productId: p.id, type: 'RESTOCK', quantity: 0 }] })).status,
    ).toBe(400);
    expect(
      (
        await adjust(header, {
          items: [
            { productId: p.id, type: 'RESTOCK', quantity: 1 },
            { productId: p.id, type: 'RESTOCK', quantity: 1 },
          ],
        })
      ).status,
    ).toBe(400);
    expect(
      (await adjust(header, { items: [{ productId: 'missing', type: 'RESTOCK', quantity: 1 }] }))
        .status,
    ).toBe(404);
  });

  it('alerts the stock team once when stock crosses the low-stock line', async () => {
    const { header } = await staffAuth(app, 'INVENTORY_MANAGER');
    await createStaff('ADMIN');
    await createStaff('ORDER_MANAGER'); // not on the stock team
    await createStaff('INVENTORY_MANAGER', 'SUSPENDED'); // inactive
    const p = await createProduct({ name: 'Wiper Blades', stockQuantity: 8 }); // default threshold 5

    await adjust(header, {
      reason: 'Damaged in store',
      items: [{ productId: p.id, type: 'DAMAGE', quantity: 2 }],
    });
    expect(await prisma.notification.count()).toBe(0); // 6: still above 5

    await adjust(header, {
      reason: 'Damaged in store',
      items: [{ productId: p.id, type: 'DAMAGE', quantity: 2 }],
    });
    const low = await prisma.notification.findMany();
    expect(low).toHaveLength(2); // the signed-in inventory manager and the admin
    expect(low[0]).toMatchObject({ type: 'LOW_STOCK', title: 'Low stock: Wiper Blades' });

    await adjust(header, {
      reason: 'Damaged in store',
      items: [{ productId: p.id, type: 'DAMAGE', quantity: 1 }],
    });
    expect(await prisma.notification.count()).toBe(2); // already low: no repeat

    await adjust(header, {
      reason: 'Stock take',
      items: [{ productId: p.id, type: 'ADJUSTMENT', newQuantity: 0 }],
    });
    expect(
      await prisma.notification.count({ where: { title: 'Out of stock: Wiper Blades' } }),
    ).toBe(2);
  });

  it('uses each product threshold over the store default', () => {
    const m = { productId: 'p', name: 'n', sku: 's' };
    expect(crossesLowStock({ ...m, before: 12, after: 10, threshold: 10 })).toBe('LOW');
    expect(crossesLowStock({ ...m, before: 10, after: 9, threshold: 10 })).toBeNull();
    expect(crossesLowStock({ ...m, before: 3, after: 0, threshold: 5 })).toBe('OUT');
    expect(crossesLowStock({ ...m, before: 0, after: 4, threshold: 5 })).toBeNull();
  });

  it('is for catalogue roles only', async () => {
    const { header } = await staffAuth(app, 'ORDER_MANAGER');
    const p = await createProduct();
    expect(
      (await adjust(header, { items: [{ productId: p.id, type: 'RESTOCK', quantity: 1 }] })).status,
    ).toBe(403);
    expect(
      (await request(app).get('/api/v1/admin/inventory/transactions').set('Authorization', header))
        .status,
    ).toBe(403);
  });
});
