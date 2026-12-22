import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetDb } from '../../../tests/helpers/db.ts';
import { createProduct } from '../../../tests/helpers/factories.ts';
import { customerAuth, makeApp, staffAuth } from '../../../tests/helpers/http.ts';
import { placeTestOrder } from '../../../tests/helpers/orders.ts';
import { prisma } from '../../lib/prisma.ts';
import { nairobiDay } from '../../utils/dates.ts';
import { resolveRange } from './reports.sql.ts';

const app = makeApp();
beforeEach(resetDb);

/** Two live orders (one paid) and one cancelled: 2300 each incl. the 300 delivery fee. */
async function seedOrders() {
  const customer = await customerAuth(app);
  const a = await placeTestOrder(app, { header: customer.header });
  await placeTestOrder(app, { quantity: 1 }); // guest, 1300
  const c = await placeTestOrder(app, { header: customer.header });
  await prisma.order.update({
    where: { orderNumber: a.order.orderNumber },
    data: { paymentStatus: 'PAID', paidAt: new Date() },
  });
  await prisma.order.update({
    where: { orderNumber: c.order.orderNumber },
    data: { status: 'CANCELLED', cancelledAt: new Date() },
  });
  return { customer, product: a.product };
}

describe('reports', () => {
  it('reports sales and revenue by Nairobi day', async () => {
    await seedOrders();
    const staff = await staffAuth(app, 'ORDER_MANAGER');
    const res = await request(app)
      .get('/api/v1/reports/sales')
      .query({ from: nairobiDay(new Date(Date.now() - 6 * 86_400_000)) })
      .set('Authorization', staff.header);
    expect(res.status).toBe(200);
    expect(res.body.data.series).toHaveLength(7); // empty days included
    expect(res.body.data.totals).toMatchObject({
      orders: 2,
      cancelled: 1,
      grossSales: 3600,
      deliveryFees: 600,
      paidOrders: 1,
      revenue: 2300,
      averageOrderValue: 1800,
      itemsSold: 3,
    });
    const today = res.body.data.series.at(-1);
    expect(today).toMatchObject({ period: nairobiDay(), orders: 2, revenue: 2300 });
    expect(res.body.data.byStatus).toMatchObject({ CANCELLED: 1, PENDING: 2 });

    const weekly = await request(app)
      .get('/api/v1/reports/sales')
      .query({ groupBy: 'month' })
      .set('Authorization', staff.header);
    expect(weekly.body.data.totals.grossSales).toBe(3600);
  });

  it('ranks best sellers and values stock', async () => {
    const { product } = await seedOrders();
    await createProduct({ stockQuantity: 0 });
    const admin = await staffAuth(app, 'ADMIN');
    const best = await request(app)
      .get('/api/v1/reports/best-sellers')
      .query({ by: 'revenue' })
      .set('Authorization', admin.header);
    expect(best.body.data.products[0]).toMatchObject({ unitsSold: 2, revenue: 2000 });
    expect(best.body.data.products).toHaveLength(2);
    expect(best.body.data.byCategory.length).toBeGreaterThan(0);

    const stock = await request(app)
      .get('/api/v1/reports/stock')
      .set('Authorization', admin.header);
    expect(stock.status).toBe(200);
    expect(stock.body.data.summary.outOfStock).toBe(1);
    const left = await prisma.product.findUniqueOrThrow({ where: { id: product.id } });
    expect(stock.body.data.summary.unitsInStock).toBeGreaterThanOrEqual(left.stockQuantity);

    const monthly = await request(app)
      .get('/api/v1/reports/monthly')
      .set('Authorization', admin.header);
    expect(monthly.body.data.months).toHaveLength(12);
    expect(monthly.body.data.totals).toMatchObject({ orders: 2, revenue: 2300 });

    const customers = await request(app)
      .get('/api/v1/reports/customers')
      .set('Authorization', admin.header);
    expect(customers.body.data.totals).toMatchObject({
      buyers: 1,
      repeatBuyers: 0,
      guestOrders: 1,
      accountOrders: 1,
    });
    expect(customers.body.data.topCustomers[0].spent).toBe(2300);
    expect(JSON.stringify(customers.body)).not.toContain('@');
  });

  it('tailors the dashboard to the role', async () => {
    await seedOrders();
    const orders = await staffAuth(app, 'ORDER_MANAGER');
    const inventory = await staffAuth(app, 'INVENTORY_MANAGER');
    const get = (header: string) =>
      request(app).get('/api/v1/reports/dashboard').set('Authorization', header);

    const o = (await get(orders.header)).body.data;
    expect(o.sales.today).toMatchObject({ orders: 2, revenue: 2300 });
    expect(o.sales.openOrders.PENDING).toBe(2);
    expect(o.sales.unpaid).toEqual({ orders: 1, amount: 1300 });
    expect(o.salesChart).toHaveLength(30);
    expect(o.recentOrders).toHaveLength(3);
    expect(o.stock).toBeNull();
    expect(o.customers).toBeNull();

    const i = (await get(inventory.header)).body.data;
    expect(i.sales).toBeNull();
    expect(i.recentOrders).toBeNull();
    expect(i.stock).toMatchObject({ pendingReviews: 0 });
    expect(i.topProducts.length).toBeGreaterThan(0);
  });

  it('guards roles and validates ranges', async () => {
    const customer = await customerAuth(app);
    const inventory = await staffAuth(app, 'INVENTORY_MANAGER');
    const orders = await staffAuth(app, 'ORDER_MANAGER');
    const get = (path: string, header: string, query = {}) =>
      request(app).get(`/api/v1/reports${path}`).query(query).set('Authorization', header);
    expect((await get('/dashboard', customer.header)).status).toBe(401);
    expect((await get('/sales', inventory.header)).status).toBe(403);
    expect((await get('/stock', orders.header)).status).toBe(403);
    expect((await get('/monthly', orders.header)).status).toBe(403);
    expect((await get('/customers', inventory.header)).status).toBe(403);
    expect(
      (await get('/sales', orders.header, { from: '2026-05-01', to: '2026-04-01' })).status,
    ).toBe(400);
    expect(
      (await get('/sales', orders.header, { from: '2024-01-01', to: '2026-01-01' })).status,
    ).toBe(400);
    expect((await get('/sales', orders.header, { from: '2026-13-01' })).status).toBe(400);
  });

  it('uses Nairobi midnight for day boundaries', () => {
    const r = resolveRange({ from: '2026-03-01', to: '2026-03-01' });
    expect(r.start.toISOString()).toBe('2026-02-28T21:00:00.000Z');
    expect(r.end.toISOString()).toBe('2026-03-01T21:00:00.000Z');
  });
});
