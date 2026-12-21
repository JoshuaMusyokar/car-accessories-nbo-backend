import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetDb } from '../../../tests/helpers/db.ts';
import { createUser, PASSWORD } from '../../../tests/helpers/factories.ts';
import { customerAuth, lastEmailToken, makeApp, staffAuth } from '../../../tests/helpers/http.ts';
import { createDocsGuard } from '../../app.ts';
import { testOutbox } from '../../lib/mailer.ts';
import { prisma } from '../../lib/prisma.ts';
import { updateStaff } from './users.service.ts';

const app = makeApp();
beforeEach(resetDb);

const adminLogin = (identifier: string, password = PASSWORD) =>
  request(app).post('/api/v1/admin/auth/login').send({ identifier, password });

describe('admin sign-in', () => {
  it('lets every staff role in and records it in the audit log', async () => {
    for (const role of ['SUPER_ADMIN', 'ADMIN', 'INVENTORY_MANAGER', 'ORDER_MANAGER'] as const) {
      const user = await createUser({ role });
      const res = await adminLogin(user.email);
      expect(res.status, role).toBe(200);
      expect(res.body.data.user.role).toBe(role);
    }
    expect(await prisma.auditLog.count({ where: { action: 'auth.admin_login' } })).toBe(4);
  });

  it('refuses customers even with the right password', async () => {
    const customer = await createUser({ role: 'CUSTOMER' });
    const res = await adminLogin(customer.email);
    expect(res.status).toBe(403);
    expect(res.body.error.message).toContain('does not have access');
    expect(await prisma.session.count()).toBe(0);
  });

  it('gives a plain 401 for a wrong password', async () => {
    const staff = await createUser({ role: 'ADMIN' });
    expect((await adminLogin(staff.email, 'wrong-pass-1')).status).toBe(401);
  });
});

describe('admin route protection', () => {
  it('needs a token', async () => {
    const res = await request(app).get('/api/v1/admin/users');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('refuses storefront tokens, even a staff member’s', async () => {
    const { header } = await customerAuth(app);
    expect(
      (await request(app).get('/api/v1/admin/users').set('Authorization', header)).status,
    ).toBe(401);
  });

  it('enforces roles: only Super Admins manage staff', async () => {
    for (const role of ['ADMIN', 'INVENTORY_MANAGER', 'ORDER_MANAGER'] as const) {
      const { header } = await staffAuth(app, role);
      const res = await request(app).get('/api/v1/admin/users').set('Authorization', header);
      expect(res.status, role).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    }
  });

  it('cuts access immediately when an account is suspended (no waiting for the token to expire)', async () => {
    const { user, header } = await staffAuth(app);
    await prisma.user.update({ where: { id: user.id }, data: { status: 'SUSPENDED' } });
    expect(
      (await request(app).get('/api/v1/admin/users').set('Authorization', header)).status,
    ).toBe(401);
  });

  it('applies a role change immediately', async () => {
    const { user, header } = await staffAuth(app);
    await prisma.user.update({ where: { id: user.id }, data: { role: 'ORDER_MANAGER' } });
    expect(
      (await request(app).get('/api/v1/admin/users').set('Authorization', header)).status,
    ).toBe(403);
  });

  it('ends access immediately after logout', async () => {
    const { header, cookie } = await staffAuth(app);
    await request(app).post('/api/v1/admin/auth/logout').set('Cookie', cookie);
    expect(
      (await request(app).get('/api/v1/admin/users').set('Authorization', header)).status,
    ).toBe(401);
  });

  it('keeps the old access token working right after a refresh', async () => {
    const { header, cookie } = await staffAuth(app);
    await request(app).post('/api/v1/admin/auth/refresh').set('Cookie', cookie);
    expect(
      (await request(app).get('/api/v1/admin/users').set('Authorization', header)).status,
    ).toBe(200);
  });
});

describe('/admin/users (Super Admin)', () => {
  it('lists staff only, with search and filters', async () => {
    const { header } = await staffAuth(app);
    await createUser({ role: 'ORDER_MANAGER', fullName: 'Achieng Odhiambo' });
    await createUser({ role: 'CUSTOMER', fullName: 'Achieng Customer' });

    const all = await request(app).get('/api/v1/admin/users').set('Authorization', header);
    expect(all.status).toBe(200);
    expect(all.body.meta).toMatchObject({ page: 1, total: 2 });
    expect(all.body.data.every((u: { role: string }) => u.role !== 'CUSTOMER')).toBe(true);
    expect(JSON.stringify(all.body)).not.toContain('passwordHash');

    const found = await request(app)
      .get('/api/v1/admin/users?q=achieng&role=ORDER_MANAGER')
      .set('Authorization', header);
    expect(found.body.data).toHaveLength(1);
    expect(found.body.data[0].fullName).toBe('Achieng Odhiambo');
  });

  it('does not expose customers through the staff endpoints', async () => {
    const { header } = await staffAuth(app);
    const customer = await createUser({ role: 'CUSTOMER' });
    expect(
      (await request(app).get(`/api/v1/admin/users/${customer.id}`).set('Authorization', header))
        .status,
    ).toBe(404);
  });

  it('invites a staff member by email; the link sets their password and lets them in', async () => {
    const { header } = await staffAuth(app);
    const res = await request(app)
      .post('/api/v1/admin/users')
      .set('Authorization', header)
      .send({ fullName: 'Kevin Mwangi', email: 'Kevin@Example.com', role: 'INVENTORY_MANAGER' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      email: 'kevin@example.com',
      role: 'INVENTORY_MANAGER',
      emailVerified: false,
    });

    expect(testOutbox.at(-1)?.to).toBe('kevin@example.com');
    expect(testOutbox.at(-1)?.text).toContain('http://localhost:5173/set-password?token=');
    expect(testOutbox.at(-1)?.text).toContain('Inventory Manager');

    const token = await lastEmailToken();
    const set = await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token, password: 'Stockroom-2026' });
    expect(set.status).toBe(200);
    expect((await adminLogin('kevin@example.com', 'Stockroom-2026')).status).toBe(200);

    const log = await prisma.auditLog.findFirstOrThrow({ where: { action: 'user.create' } });
    expect(log.changes).toMatchObject({
      email: 'kevin@example.com',
      role: 'INVENTORY_MANAGER',
      invited: true,
    });
  });

  it('can create a staff member with a password instead', async () => {
    const { header } = await staffAuth(app);
    const res = await request(app).post('/api/v1/admin/users').set('Authorization', header).send({
      fullName: 'Grace Njeri',
      email: 'grace@example.com',
      role: 'ORDER_MANAGER',
      password: 'Orders-2026x',
    });
    expect(res.status).toBe(201);
    expect(testOutbox).toHaveLength(0);
    expect((await adminLogin('grace@example.com', 'Orders-2026x')).status).toBe(200);
  });

  it('refuses the CUSTOMER role, duplicate emails and unknown fields', async () => {
    const { header, user } = await staffAuth(app);
    const customerRole = await request(app)
      .post('/api/v1/admin/users')
      .set('Authorization', header)
      .send({ fullName: 'X Y', email: 'x@example.com', role: 'CUSTOMER' });
    expect(customerRole.status).toBe(400);

    const duplicate = await request(app)
      .post('/api/v1/admin/users')
      .set('Authorization', header)
      .send({ fullName: 'X Y', email: user.email, role: 'ADMIN' });
    expect(duplicate.status).toBe(409);

    const extra = await request(app)
      .post('/api/v1/admin/users')
      .set('Authorization', header)
      .send({ fullName: 'X Y', email: 'y@example.com', role: 'ADMIN', status: 'ACTIVE' });
    expect(extra.status).toBe(400);
  });

  it('suspending a staff member signs them out everywhere, and is audited', async () => {
    const { header } = await staffAuth(app);
    const target = await staffAuth(app, 'ORDER_MANAGER');

    const res = await request(app)
      .patch(`/api/v1/admin/users/${target.user.id}`)
      .set('Authorization', header)
      .send({ status: 'SUSPENDED' });
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('SUSPENDED');

    expect(
      (await request(app).post('/api/v1/admin/auth/refresh').set('Cookie', target.cookie)).status,
    ).toBe(401);
    const log = await prisma.auditLog.findFirstOrThrow({ where: { action: 'user.update' } });
    expect(log.changes).toEqual({ before: { status: 'ACTIVE' }, after: { status: 'SUSPENDED' } });
  });

  it('changes roles', async () => {
    const { header } = await staffAuth(app);
    const target = await createUser({ role: 'ORDER_MANAGER' });
    const res = await request(app)
      .patch(`/api/v1/admin/users/${target.id}`)
      .set('Authorization', header)
      .send({ role: 'ADMIN', fullName: 'Promoted Person' });
    expect(res.body.data).toMatchObject({ role: 'ADMIN', fullName: 'Promoted Person' });
  });

  it('will not let you change your own role or status', async () => {
    const { header, user } = await staffAuth(app);
    await createUser({ role: 'SUPER_ADMIN' });
    for (const body of [{ role: 'ADMIN' }, { status: 'DISABLED' }]) {
      const res = await request(app)
        .patch(`/api/v1/admin/users/${user.id}`)
        .set('Authorization', header)
        .send(body);
      expect(res.status).toBe(400);
    }
    const name = await request(app)
      .patch(`/api/v1/admin/users/${user.id}`)
      .set('Authorization', header)
      .send({ fullName: 'Owner' });
    expect(name.status).toBe(200);
  });

  it('never ends up with no active Super Admin, even when two demote each other at once', async () => {
    // Straight to the service, so both transactions really overlap (over HTTP the
    // second request is usually stopped earlier by the role check).
    for (let round = 0; round < 5; round++) {
      await prisma.user.deleteMany();
      const a = await createUser({ role: 'SUPER_ADMIN' });
      const b = await createUser({ role: 'SUPER_ADMIN' });
      const results = await Promise.allSettled([
        updateStaff(b.id, { role: 'ADMIN' }, { actorId: a.id }),
        updateStaff(a.id, { role: 'ADMIN' }, { actorId: b.id }),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect(await prisma.user.count({ where: { role: 'SUPER_ADMIN', status: 'ACTIVE' } })).toBe(1);
    }
  });

  it('refuses to demote or disable the last active Super Admin', async () => {
    const owner = await createUser({ role: 'SUPER_ADMIN' });
    // Called directly: through the API the caller is always another active Super Admin.
    for (const body of [{ role: 'ADMIN' as const }, { status: 'DISABLED' as const }]) {
      await expect(updateStaff(owner.id, body, {})).rejects.toThrow(
        'at least one active Super Admin',
      );
    }
    const renamed = await updateStaff(owner.id, { fullName: 'Shop Owner' }, {});
    expect(renamed.fullName).toBe('Shop Owner');
  });

  it('signs a staff member out everywhere on request', async () => {
    const { header } = await staffAuth(app);
    const target = await staffAuth(app, 'INVENTORY_MANAGER');
    const res = await request(app)
      .post(`/api/v1/admin/users/${target.user.id}/revoke-sessions`)
      .set('Authorization', header);
    expect(res.body.data).toEqual({ sessionsEnded: 1 });
    expect(
      (await request(app).post('/api/v1/admin/auth/refresh').set('Cookie', target.cookie)).status,
    ).toBe(401);
  });

  it('404s on an unknown id', async () => {
    const { header } = await staffAuth(app);
    const res = await request(app)
      .patch('/api/v1/admin/users/does-not-exist')
      .set('Authorization', header)
      .send({ fullName: 'Nobody Here' });
    expect(res.status).toBe(404);
  });
});

describe('API docs protection (production)', () => {
  it('asks for an Admin or Super Admin login', async () => {
    const protectedApp = makeApp({ protectDocs: true });
    const admin = await createUser({ role: 'ADMIN' });
    const manager = await createUser({ role: 'ORDER_MANAGER' });
    const basic = (email: string, password: string) =>
      `Basic ${Buffer.from(`${email}:${password}`).toString('base64')}`;

    const none = await request(protectedApp).get('/api/docs/openapi.json');
    expect(none.status).toBe(401);
    expect(none.headers['www-authenticate']).toContain('Basic');

    const wrong = await request(protectedApp)
      .get('/api/docs/openapi.json')
      .set('Authorization', basic(admin.email, 'wrong-pass-1'));
    expect(wrong.status).toBe(401);

    const notAllowed = await request(protectedApp)
      .get('/api/docs/openapi.json')
      .set('Authorization', basic(manager.email, PASSWORD));
    expect(notAllowed.status).toBe(401);

    const ok = await request(protectedApp)
      .get('/api/docs/openapi.json')
      .set('Authorization', basic(admin.email, PASSWORD));
    expect(ok.status).toBe(200);
    expect(ok.body.paths['/api/v1/auth/login']).toBeDefined();
  });

  it('is open when disabled (development)', () => {
    expect(createDocsGuard(false)).toBeTypeOf('function');
  });
});
