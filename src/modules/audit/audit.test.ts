import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetDb } from '../../../tests/helpers/db.ts';
import { makeApp, staffAuth } from '../../../tests/helpers/http.ts';
import { nairobiDay } from '../../utils/dates.ts';

const app = makeApp();
beforeEach(resetDb);

describe('audit log', () => {
  it('lets management browse and filter who changed what', async () => {
    const admin = await staffAuth(app, 'ADMIN');
    const category = await request(app)
      .post('/api/v1/admin/categories')
      .set('Authorization', admin.header)
      .send({ name: 'Seat Covers' });
    expect(category.status).toBe(201);
    await request(app)
      .patch(`/api/v1/admin/categories/${category.body.data.id}`)
      .set('Authorization', admin.header)
      .send({ name: 'Seat & Steering Covers' });

    const get = (query = {}) =>
      request(app).get('/api/v1/admin/audit-logs').query(query).set('Authorization', admin.header);

    const all = await get();
    expect(all.status).toBe(200);
    // Sign-in, create, update; newest first.
    expect(all.body.data.map((e: { action: string }) => e.action)).toEqual([
      'category.update',
      'category.create',
      'auth.admin_login',
    ]);
    expect(all.body.data[0].actor).toMatchObject({ id: admin.user.id, role: 'ADMIN' });
    expect(all.body.data[0].changes).toMatchObject({ after: { name: 'Seat & Steering Covers' } });

    const one = await get({ entityType: 'Category', entityId: category.body.data.id });
    expect(one.body.meta.total).toBe(2);
    expect((await get({ action: 'category.' })).body.meta.total).toBe(2);
    expect((await get({ action: 'auth.admin_login' })).body.meta.total).toBe(1);
    expect((await get({ from: nairobiDay(), to: nairobiDay() })).body.meta.total).toBe(3);
    expect((await get({ to: '2020-01-01' })).body.meta.total).toBe(0);

    expect((await get({ action: 'DROP TABLE' })).status).toBe(400);
    expect((await get({ from: '2026-05-02', to: '2026-05-01' })).status).toBe(400);
    expect(JSON.stringify(all.body)).not.toMatch(/password|tokenHash/i);
  });

  it('is closed to inventory and order staff', async () => {
    for (const role of ['INVENTORY_MANAGER', 'ORDER_MANAGER'] as const) {
      const staff = await staffAuth(app, role);
      const res = await request(app)
        .get('/api/v1/admin/audit-logs')
        .set('Authorization', staff.header);
      expect(res.status).toBe(403);
    }
  });
});
