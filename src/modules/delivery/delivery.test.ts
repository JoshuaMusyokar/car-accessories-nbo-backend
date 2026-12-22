import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetDb } from '../../../tests/helpers/db.ts';
import { createZone } from '../../../tests/helpers/factories.ts';
import { customerAuth, makeApp, staffAuth } from '../../../tests/helpers/http.ts';
import { placeTestOrder } from '../../../tests/helpers/orders.ts';
import { testOutbox } from '../../lib/mailer.ts';
import { prisma } from '../../lib/prisma.ts';
import { nairobiDay, nairobiDaysAhead } from '../../utils/dates.ts';

const app = makeApp();
beforeEach(async () => {
  await resetDb();
  testOutbox.length = 0;
});

const zones = '/api/v1/admin/delivery/zones';

describe('public zones', () => {
  it('lists active zones and matches a place, cacheably', async () => {
    await createZone({ name: 'Westlands', towns: ['Westlands'], fee: 300 });
    await createZone({ name: 'Old', isActive: false });
    const list = await request(app).get('/api/v1/delivery/zones');
    expect(list.headers['cache-control']).toContain('public');
    expect(list.body.data.map((z: { name: string }) => z.name)).toEqual(['Westlands']);

    const hit = await request(app)
      .get('/api/v1/delivery/zones/match')
      .query({ county: 'nairobi', town: ' WESTLANDS ' });
    expect(hit.body.data.zone).toMatchObject({ name: 'Westlands', fee: 300 });
    const miss = await request(app)
      .get('/api/v1/delivery/zones/match')
      .query({ county: 'Turkana', town: 'Lodwar' });
    expect(miss.body.data.zone).toBeNull();
    expect((await request(app).get('/api/v1/delivery/zones/match')).status).toBe(400);
  });
});

describe('admin zones', () => {
  it('creates, updates and orders zones, refusing overlapping towns', async () => {
    const admin = await staffAuth(app, 'ADMIN');
    const post = (body: object) =>
      request(app).post(zones).set('Authorization', admin.header).send(body);

    const a = await post({
      name: 'Westlands',
      county: 'Nairobi',
      towns: ['Westlands', 'westlands ', 'Parklands'],
      fee: 300,
      freeDeliveryThreshold: 10000,
      estimatedDaysMin: 0,
      estimatedDaysMax: 1,
    });
    expect(a.status).toBe(201);
    expect(a.body.data).toMatchObject({
      towns: ['Westlands', 'Parklands'],
      fee: 300,
      freeDeliveryThreshold: 10000,
      isActive: true,
      deliveryCount: 0,
    });

    const clash = await post({ name: 'West 2', county: 'NAIROBI', towns: ['Parklands'], fee: 250 });
    expect(clash.status).toBe(409);
    expect(clash.body.error.details[0].message).toBe('Parklands is already in Westlands');
    // The same town name in another county is fine, and so is an inactive zone.
    expect(
      (await post({ name: 'Kiambu Parklands', county: 'Kiambu', towns: ['Parklands'], fee: 400 }))
        .status,
    ).toBe(201);
    expect(
      (
        await post({
          name: 'Draft',
          county: 'Nairobi',
          towns: ['Parklands'],
          fee: 1,
          isActive: false,
        })
      ).status,
    ).toBe(201);

    const wide = await post({ name: 'Rest of Machakos', county: 'Machakos', fee: 600 });
    expect(wide.body.data.towns).toEqual([]);
    expect((await post({ name: 'Machakos 2', county: 'Machakos', fee: 500 })).status).toBe(409);
    expect((await post({ name: 'Westlands', county: 'Mombasa', fee: 1 })).status).toBe(409); // name taken
    expect(
      (
        await post({
          name: 'Bad days',
          county: 'Nakuru',
          fee: 1,
          estimatedDaysMin: 3,
          estimatedDaysMax: 1,
        })
      ).status,
    ).toBe(400);

    const patch = await request(app)
      .patch(`${zones}/${a.body.data.id}`)
      .set('Authorization', admin.header)
      .send({ fee: 350, estimatedDaysMin: 2 });
    expect(patch.status).toBe(400); // min 2 > existing max 1
    const ok = await request(app)
      .patch(`${zones}/${a.body.data.id}`)
      .set('Authorization', admin.header)
      .send({ fee: 350, freeDeliveryThreshold: null });
    expect(ok.body.data).toMatchObject({ fee: 350, freeDeliveryThreshold: null });
    expect(await prisma.auditLog.count({ where: { action: 'delivery_zone.update' } })).toBe(1);

    const all = (await request(app).get(zones).set('Authorization', admin.header)).body.data as {
      id: string;
    }[];
    const reversed = all.map((z) => z.id).reverse();
    const reordered = await request(app)
      .patch(`${zones}/reorder`)
      .set('Authorization', admin.header)
      .send({ ids: reversed });
    expect(reordered.body.data.map((z: { id: string }) => z.id)).toEqual(reversed);
    const partial = await request(app)
      .patch(`${zones}/reorder`)
      .set('Authorization', admin.header)
      .send({ ids: reversed.slice(1) });
    expect(partial.status).toBe(400);
  });

  it('deletes only zones no order has used', async () => {
    const admin = await staffAuth(app, 'SUPER_ADMIN');
    const { zone } = await placeTestOrder(app);
    const used = await request(app)
      .delete(`${zones}/${zone.id}`)
      .set('Authorization', admin.header);
    expect(used.status).toBe(409);
    expect(used.body.error.message).toContain('Deactivate it instead');

    const spare = await createZone({ name: 'Spare', county: 'Kisumu', towns: [] });
    const { user, header } = await customerAuth(app);
    await prisma.address.create({
      data: {
        userId: user.id,
        recipientName: 'X',
        phone: '254712345678',
        county: 'Kisumu',
        town: 'Kisumu',
        deliveryZoneId: spare.id,
        isDefault: true,
      },
    });
    expect(
      (await request(app).delete(`${zones}/${spare.id}`).set('Authorization', admin.header)).status,
    ).toBe(204);
    const book = await request(app).get('/api/v1/account/addresses').set('Authorization', header);
    expect(book.body.data[0].deliveryZone).toBeNull();
  });

  it('lets order staff read zones but not change them', async () => {
    const orders = await staffAuth(app, 'ORDER_MANAGER');
    const zone = await createZone();
    expect((await request(app).get(zones).set('Authorization', orders.header)).status).toBe(200);
    expect(
      (
        await request(app)
          .patch(`${zones}/${zone.id}`)
          .set('Authorization', orders.header)
          .send({ fee: 1 })
      ).status,
    ).toBe(403);
    expect((await request(app).get(zones)).status).toBe(401);
  });
});

describe('deliveries', () => {
  const move = (header: string, orderId: string, status: string) =>
    request(app)
      .patch(`/api/v1/admin/orders/${orderId}/status`)
      .set('Authorization', header)
      .send({ status });

  it('runs a delivery from dispatch to doorstep, keeping the order in step', async () => {
    const staff = await staffAuth(app, 'ORDER_MANAGER');
    const me = await customerAuth(app);
    await createZone({ name: 'Westlands', towns: ['Westlands'], estimatedDaysMax: 2 });
    const { order } = await placeTestOrder(app, { header: me.header });
    const delivery = await prisma.delivery.findUniqueOrThrow({ where: { orderId: order.id } });
    // Promised by the zone: two Nairobi days from today.
    expect(delivery.estimatedDeliveryDate?.toISOString()).toBe(nairobiDaysAhead(2).toISOString());
    const url = `/api/v1/admin/deliveries/${delivery.id}`;
    const setStatus = (status: string, note?: string) =>
      request(app).patch(`${url}/status`).set('Authorization', staff.header).send({ status, note });

    const early = await setStatus('DISPATCHED');
    expect(early.status).toBe(409);
    expect(early.body.error.message).toContain('ready for dispatch');

    for (const s of ['CONFIRMED', 'PROCESSING', 'READY_FOR_DISPATCH'])
      await move(staff.header, order.id, s);
    const assigned = await request(app)
      .patch(url)
      .set('Authorization', staff.header)
      .send({ riderName: 'Kamau', riderPhone: '0700 111 222', notes: 'Gate code 1234' });
    expect(assigned.body.data).toMatchObject({
      riderPhone: '254700111222',
      nextStatuses: ['SCHEDULED', 'DISPATCHED'],
    });

    const scheduled = await setStatus('SCHEDULED');
    expect(scheduled.body.data.status).toBe('SCHEDULED');
    const dispatched = await setStatus('DISPATCHED', 'Out with Kamau this afternoon');
    expect(dispatched.body.data).toMatchObject({
      status: 'DISPATCHED',
      dispatchedAt: expect.any(String),
      order: { status: 'SHIPPED', amountToCollect: 2300 },
    });
    expect(testOutbox.at(-1)?.text).toContain('Your rider: Kamau (254700111222)');

    // While on the way the customer sees the rider, never the internal notes.
    const mine = await request(app)
      .get(`/api/v1/orders/${order.orderNumber}`)
      .set('Authorization', me.header);
    expect(mine.body.data.delivery).toMatchObject({ status: 'DISPATCHED', riderName: 'Kamau' });
    expect(JSON.stringify(mine.body)).not.toContain('Gate code');

    const failed = await setStatus('FAILED', 'Nobody at the gate');
    expect(failed.body.data.order.status).toBe('SHIPPED');
    expect(testOutbox.at(-1)?.subject).toContain('could not deliver');
    expect(
      await prisma.notification.findFirst({
        where: { userId: me.user.id, title: { contains: 'delivery attempt failed' } },
      }),
    ).toMatchObject({ body: 'Nobody at the gate' });

    await setStatus('DISPATCHED');
    const delivered = await setStatus('DELIVERED');
    expect(delivered.body.data).toMatchObject({
      status: 'DELIVERED',
      deliveredAt: expect.any(String),
      nextStatuses: [],
      order: { status: 'DELIVERED' },
    });
    const after = await request(app)
      .get(`/api/v1/orders/${order.orderNumber}`)
      .set('Authorization', me.header);
    expect(after.body.data.delivery.riderName).toBeNull();
    expect((await setStatus('FAILED')).status).toBe(409);
    expect(await prisma.auditLog.count({ where: { action: 'delivery.status' } })).toBe(5);
  });

  it('marks a pickup collected and refuses riders for it', async () => {
    const staff = await staffAuth(app, 'ORDER_MANAGER');
    const { order } = await placeTestOrder(app, { pickup: true });
    const delivery = await prisma.delivery.findUniqueOrThrow({ where: { orderId: order.id } });
    expect(delivery).toMatchObject({ method: 'PICKUP', zoneId: null, estimatedDeliveryDate: null });
    const url = `/api/v1/admin/deliveries/${delivery.id}`;
    expect(
      (await request(app).patch(url).set('Authorization', staff.header).send({ riderName: 'X' }))
        .status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .patch(`${url}/status`)
          .set('Authorization', staff.header)
          .send({ status: 'DISPATCHED' })
      ).status,
    ).toBe(409);
    expect(
      (
        await request(app)
          .patch(`${url}/status`)
          .set('Authorization', staff.header)
          .send({ status: 'DELIVERED' })
      ).status,
    ).toBe(409);
    for (const s of ['CONFIRMED', 'PROCESSING', 'READY_FOR_DISPATCH'])
      await move(staff.header, order.id, s);
    const collected = await request(app)
      .patch(`${url}/status`)
      .set('Authorization', staff.header)
      .send({ status: 'DELIVERED' });
    expect(collected.body.data).toMatchObject({
      status: 'DELIVERED',
      order: { status: 'DELIVERED' },
    });
  });

  it('only records a return once the order is cancelled', async () => {
    const staff = await staffAuth(app, 'ADMIN');
    const { order, product } = await placeTestOrder(app);
    const delivery = await prisma.delivery.findUniqueOrThrow({ where: { orderId: order.id } });
    const url = `/api/v1/admin/deliveries/${delivery.id}/status`;
    for (const s of ['CONFIRMED', 'PROCESSING', 'READY_FOR_DISPATCH'])
      await move(staff.header, order.id, s);
    await request(app).patch(url).set('Authorization', staff.header).send({ status: 'DISPATCHED' });
    await move(staff.header, order.id, 'CANCELLED');
    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).stockQuantity,
    ).toBe(10);

    const res = await request(app)
      .get(`/api/v1/admin/deliveries/${delivery.id}`)
      .set('Authorization', staff.header);
    expect(res.body.data.nextStatuses).toEqual(['RETURNED']);
    // Goods still out on a cancelled order are work to do until they come back.
    const openIds = async () =>
      (
        await request(app)
          .get('/api/v1/admin/deliveries')
          .query({ open: 'true' })
          .set('Authorization', staff.header)
      ).body.data.map((d: { id: string }) => d.id);
    expect(await openIds()).toEqual([delivery.id]);
    expect(
      (
        await request(app)
          .patch(url)
          .set('Authorization', staff.header)
          .send({ status: 'DELIVERED' })
      ).status,
    ).toBe(409);
    const returned = await request(app)
      .patch(url)
      .set('Authorization', staff.header)
      .send({ status: 'RETURNED' });
    expect(returned.body.data).toMatchObject({
      status: 'RETURNED',
      order: { status: 'CANCELLED', amountToCollect: 0 },
    });
    expect(await openIds()).toEqual([]);
  });

  it('lists the dispatch board with filters, and only order staff change it', async () => {
    const reader = await staffAuth(app, 'INVENTORY_MANAGER');
    const staff = await staffAuth(app, 'ORDER_MANAGER');
    const { order: a } = await placeTestOrder(app);
    const { order: b } = await placeTestOrder(app, { pickup: true });
    await move(staff.header, b.id, 'CANCELLED');
    await prisma.delivery.updateMany({
      where: { orderId: a.id },
      data: { riderName: 'Kamau', trackingReference: 'TRK-77' },
    });

    const get = (query: Record<string, string>) =>
      request(app).get('/api/v1/admin/deliveries').set('Authorization', reader.header).query(query);
    expect((await get({})).body.meta.total).toBe(2);
    const open = await get({ open: 'true' });
    expect(
      open.body.data.map((d: { order: { orderNumber: string } }) => d.order.orderNumber),
    ).toEqual([a.orderNumber]);
    expect(open.body.data[0]).toMatchObject({
      method: 'DELIVERY',
      address: { town: 'Westlands' },
      order: { amountToCollect: 2300, lineCount: 1 },
    });
    expect((await get({ q: 'kamau' })).body.meta.total).toBe(1);
    expect((await get({ q: 'trk-77' })).body.meta.total).toBe(1);
    expect((await get({ method: 'PICKUP' })).body.data[0].order.orderNumber).toBe(b.orderNumber);
    expect((await get({ status: 'PENDING' })).body.meta.total).toBe(2);
    const today = nairobiDay(nairobiDaysAhead(1));
    expect((await get({ date: today, sort: 'estimated' })).body.meta.total).toBe(1);

    const id = open.body.data[0].id as string;
    expect(
      (
        await request(app)
          .patch(`/api/v1/admin/deliveries/${id}`)
          .set('Authorization', reader.header)
          .send({ riderName: 'X' })
      ).status,
    ).toBe(403);
    const me = await customerAuth(app);
    expect(
      (await request(app).get('/api/v1/admin/deliveries').set('Authorization', me.header)).status,
    ).toBe(401);
    expect(
      (
        await request(app)
          .patch(`/api/v1/admin/deliveries/${id}`)
          .set('Authorization', staff.header)
          .send({ extra: 1 })
      ).status,
    ).toBe(400);
  });
});
