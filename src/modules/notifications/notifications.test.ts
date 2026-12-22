import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetDb } from '../../../tests/helpers/db.ts';
import { customerAuth, makeApp, staffAuth } from '../../../tests/helpers/http.ts';
import { placeTestOrder } from '../../../tests/helpers/orders.ts';
import { prisma } from '../../lib/prisma.ts';

const app = makeApp();
beforeEach(resetDb);

const seed = (userId: string, n: number, read = false) =>
  prisma.notification.createMany({
    data: Array.from({ length: n }, (_, i) => ({
      userId,
      type: 'SYSTEM' as const,
      title: `Note ${i}`,
      body: 'Hello',
      readAt: read ? new Date() : null,
    })),
  });

describe('notifications', () => {
  it('lists, counts, reads and clears my own notifications', async () => {
    const me = await customerAuth(app);
    const other = await customerAuth(app);
    await seed(me.user.id, 3);
    await seed(other.user.id, 2);
    const base = '/api/v1/notifications';
    const get = (path = '', query = {}) =>
      request(app).get(`${base}${path}`).query(query).set('Authorization', me.header);

    const list = await get();
    expect(list.body.data).toHaveLength(3);
    expect(list.body.meta).toMatchObject({ total: 3, unread: 3 });
    expect((await get('/unread-count')).body.data).toEqual({ unread: 3 });

    const id = list.body.data[0].id as string;
    const read = await request(app).patch(`${base}/${id}/read`).set('Authorization', me.header);
    expect(read.body.data.read).toBe(true);
    expect((await get('', { unread: 'true' })).body.meta.total).toBe(2);

    // Someone else's notification is not found.
    const theirs = await prisma.notification.findFirstOrThrow({ where: { userId: other.user.id } });
    expect(
      (await request(app).patch(`${base}/${theirs.id}/read`).set('Authorization', me.header))
        .status,
    ).toBe(404);
    expect(
      (await request(app).delete(`${base}/${theirs.id}`).set('Authorization', me.header)).status,
    ).toBe(404);

    expect(
      (await request(app).patch(`${base}/read-all`).set('Authorization', me.header)).body.data,
    ).toEqual({ updated: 2 });
    expect(
      (await request(app).delete(`${base}/read`).set('Authorization', me.header)).body.data,
    ).toEqual({ deleted: 3 });
    expect(await prisma.notification.count({ where: { userId: other.user.id } })).toBe(2);
  });

  it('gives staff their own feed (new orders) and keeps the two apps apart', async () => {
    const staff = await staffAuth(app, 'ORDER_MANAGER');
    const me = await customerAuth(app);
    await placeTestOrder(app);
    const feed = await request(app)
      .get('/api/v1/admin/notifications')
      .set('Authorization', staff.header);
    expect(feed.body.data[0]).toMatchObject({
      type: 'NEW_ORDER',
      read: false,
      link: expect.stringMatching(/^\/orders\//),
    });
    expect(
      (await request(app).get('/api/v1/admin/notifications').set('Authorization', me.header))
        .status,
    ).toBe(401);
    expect(
      (await request(app).get('/api/v1/notifications').set('Authorization', staff.header)).status,
    ).toBe(401);
    expect((await request(app).get('/api/v1/notifications')).status).toBe(401);
  });
});
