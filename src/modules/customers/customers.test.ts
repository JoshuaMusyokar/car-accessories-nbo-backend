import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetDb } from '../../../tests/helpers/db.ts';
import { createUser } from '../../../tests/helpers/factories.ts';
import { customerAuth, makeApp, staffAuth } from '../../../tests/helpers/http.ts';
import { placeTestOrder } from '../../../tests/helpers/orders.ts';
import { prisma } from '../../lib/prisma.ts';

const app = makeApp();
beforeEach(resetDb);
const base = '/api/v1/admin/customers';

describe('admin customers', () => {
  it('lists customers with order totals, searches and shows details', async () => {
    const buyer = await customerAuth(app);
    const quiet = await createUser({ role: 'CUSTOMER', fullName: 'Zawadi Quiet' });
    const { order } = await placeTestOrder(app, { header: buyer.header });
    await placeTestOrder(app, { header: buyer.header });
    await prisma.order.update({
      where: { orderNumber: order.orderNumber },
      data: { paymentStatus: 'PAID', paidAt: new Date() },
    });
    const staff = await staffAuth(app, 'ORDER_MANAGER');
    const get = (path = '', query = {}) =>
      request(app).get(`${base}${path}`).query(query).set('Authorization', staff.header);

    const list = await get('', { sort: 'top_spenders' });
    expect(list.status).toBe(200);
    expect(list.body.meta.total).toBe(2); // staff are not customers
    expect(list.body.data[0]).toMatchObject({ id: buyer.user.id, orderCount: 2, totalSpent: 2300 });
    expect(list.body.data[1]).toMatchObject({ id: quiet.id, orderCount: 0, totalSpent: 0 });
    expect(JSON.stringify(list.body)).not.toContain('passwordHash');

    expect((await get('', { q: 'zawadi' })).body.data.map((c: { id: string }) => c.id)).toEqual([
      quiet.id,
    ]);
    if (buyer.user.phone) {
      const local = `0${buyer.user.phone.slice(3)}`;
      expect((await get('', { q: local })).body.data[0].id).toBe(buyer.user.id);
    }

    const detail = await get(`/${buyer.user.id}`);
    expect(detail.body.data).toMatchObject({ orderCount: 2, reviewCount: 0 });
    expect(detail.body.data.recentOrders).toHaveLength(2);
    const staffDetail = await get(`/${staff.user.id}`);
    expect(staffDetail.status).toBe(404);
  });

  it('lets management suspend a customer and signs them out', async () => {
    const customer = await customerAuth(app);
    const admin = await staffAuth(app, 'ADMIN');
    const orders = await staffAuth(app, 'ORDER_MANAGER');
    const patch = (header: string, body: object) =>
      request(app)
        .patch(`${base}/${customer.user.id}/status`)
        .set('Authorization', header)
        .send(body);

    expect((await patch(orders.header, { status: 'SUSPENDED' })).status).toBe(403);
    expect((await patch(admin.header, { status: 'BANNED' })).status).toBe(400);

    const res = await patch(admin.header, { status: 'SUSPENDED', reason: 'Fake orders' });
    expect(res.body.data.status).toBe('SUSPENDED');
    expect((await patch(admin.header, { status: 'SUSPENDED' })).status).toBe(400);
    // Sessions are gone: the refresh cookie no longer works.
    const refresh = await request(app).post('/api/v1/auth/refresh').set('Cookie', customer.cookie);
    expect(refresh.status).toBe(401);
    expect(
      await prisma.session.count({ where: { userId: customer.user.id, revokedAt: null } }),
    ).toBe(0);
    const log = await prisma.auditLog.findFirstOrThrow({ where: { action: 'customer.status' } });
    expect(log.changes).toMatchObject({ reason: 'Fake orders', after: { status: 'SUSPENDED' } });

    expect((await patch(admin.header, { status: 'ACTIVE' })).body.data.status).toBe('ACTIVE');
  });

  it('is closed to customers and inventory staff', async () => {
    const customer = await customerAuth(app);
    const inventory = await staffAuth(app, 'INVENTORY_MANAGER');
    expect((await request(app).get(base).set('Authorization', customer.header)).status).toBe(401);
    expect((await request(app).get(base).set('Authorization', inventory.header)).status).toBe(403);
  });
});
