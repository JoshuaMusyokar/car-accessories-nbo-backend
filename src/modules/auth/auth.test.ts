import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetDb } from '../../../tests/helpers/db.ts';
import { createUser, PASSWORD } from '../../../tests/helpers/factories.ts';
import {
  customerAuth,
  lastEmailToken,
  makeApp,
  storefrontCookie,
} from '../../../tests/helpers/http.ts';
import { testOutbox } from '../../lib/mailer.ts';
import { prisma } from '../../lib/prisma.ts';

const app = makeApp();
beforeEach(resetDb);

const newCustomer = {
  fullName: 'Wanjiku Kamau',
  email: 'Wanjiku@Example.com',
  phone: '0712 345 678',
  password: 'Seatcover2026',
};

const register = (body: Record<string, unknown> = newCustomer) =>
  request(app).post('/api/v1/auth/register').send(body);
const login = (identifier: string, password = PASSWORD) =>
  request(app).post('/api/v1/auth/login').send({ identifier, password });

describe('POST /auth/register', () => {
  it('creates a customer, signs them in and emails a confirmation link', async () => {
    const res = await register();
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      tokenType: 'Bearer',
      expiresIn: 900,
      user: {
        fullName: 'Wanjiku Kamau',
        email: 'wanjiku@example.com',
        phone: '254712345678',
        role: 'CUSTOMER',
        status: 'ACTIVE',
        emailVerified: false,
      },
    });
    expect(res.body.data.accessToken).toBeTypeOf('string');
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|refreshToken|Seatcover2026/);

    const cookie = (res.headers['set-cookie'] as unknown as string[]).find((c) =>
      c.startsWith('can_rt='),
    );
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/Path=\/api\/v1\/auth/);
    expect(cookie).toMatch(/SameSite=Lax/);
    expect(res.headers['cache-control']).toBe('no-store');

    expect(testOutbox).toHaveLength(1);
    expect(testOutbox[0]).toMatchObject({ to: 'wanjiku@example.com' });
    expect(testOutbox[0]?.text).toContain('http://localhost:3000/verify-email?token=');

    const user = await prisma.user.findUniqueOrThrow({ where: { email: 'wanjiku@example.com' } });
    expect(user.passwordHash).toMatch(/^\$2[aby]\$12\$/);
  });

  it('rejects a duplicate email or phone with 409 on the right field', async () => {
    await register();
    const sameEmail = await register({ ...newCustomer, phone: '0722000000' });
    expect(sameEmail.status).toBe(409);
    expect(sameEmail.body.error.details).toEqual([
      { path: 'email', message: 'Already registered' },
    ]);

    const samePhone = await register({
      ...newCustomer,
      email: 'other@example.com',
      phone: '+254712345678',
    });
    expect(samePhone.status).toBe(409);
    expect(samePhone.body.error.details[0].path).toBe('phone');
  });

  it('validates every field and rejects unknown ones', async () => {
    const res = await register({
      fullName: 'W',
      email: 'not-an-email',
      phone: '12345',
      password: 'short',
      role: 'SUPER_ADMIN',
    });
    expect(res.status).toBe(400);
    const paths = res.body.error.details.map((d: { path: string }) => d.path);
    expect(paths).toEqual(expect.arrayContaining(['fullName', 'email', 'phone', 'password']));
    expect(JSON.stringify(res.body.error.details)).toContain('role');
    expect(await prisma.user.count()).toBe(0);
  });

  it('requires a password with a letter and a number', async () => {
    const res = await register({ ...newCustomer, password: 'onlyletters' });
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].message).toBe('Password must contain a number');
  });
});

describe('POST /auth/login', () => {
  it('signs in with an email, case-insensitively', async () => {
    const user = await createUser({ email: 'driver@example.com' });
    const res = await login('  DRIVER@example.com ');
    expect(res.status).toBe(200);
    expect(res.body.data.user.id).toBe(user.id);
    const after = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after.lastLoginAt).not.toBeNull();
  });

  it('signs in with a phone number typed in any common format', async () => {
    const user = await createUser({ phone: '254798765432' });
    for (const typed of ['0798765432', '+254 798 765 432', '798765432']) {
      const res = await login(typed);
      expect(res.status, typed).toBe(200);
      expect(res.body.data.user.id).toBe(user.id);
    }
  });

  it('gives the same 401 for a wrong password and an unknown account', async () => {
    const user = await createUser();
    const wrong = await login(user.email, 'wrong-password-1');
    const unknown = await login('ghost@example.com');
    const badPhone = await login('0700');
    for (const res of [wrong, unknown, badPhone]) {
      expect(res.status).toBe(401);
      expect(res.body.error).toEqual({
        code: 'UNAUTHORIZED',
        message: 'Incorrect email/phone or password',
      });
    }
  });

  it('refuses suspended and disabled accounts once the password is right', async () => {
    for (const status of ['SUSPENDED', 'DISABLED'] as const) {
      const user = await createUser({ status });
      const res = await login(user.email);
      expect(res.status).toBe(403);
      expect(res.body.error.message).toContain('suspended');
      expect(await prisma.session.count({ where: { userId: user.id } })).toBe(0);
    }
  });

  it('lets staff shop on the storefront with a storefront-only session', async () => {
    const staff = await createUser({ role: 'ADMIN' });
    const res = await login(staff.email);
    expect(res.status).toBe(200);
    const admin = await request(app)
      .get('/api/v1/admin/users')
      .set('Authorization', `Bearer ${res.body.data.accessToken}`);
    expect(admin.status).toBe(401);
  });

  it('validates the body', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({ identifier: 'x' });
    expect(res.status).toBe(400);
    expect(res.body.error.details.map((d: { path: string }) => d.path)).toEqual(
      expect.arrayContaining(['identifier', 'password']),
    );
  });
});

describe('rate limits', () => {
  it('blocks the 11th attempt on one account from one IP, but not other accounts', async () => {
    const limited = makeApp({ rateLimits: true });
    const user = await createUser();
    const attempt = (identifier: string) =>
      request(limited).post('/api/v1/auth/login').send({ identifier, password: 'wrong-pass-1' });
    for (let i = 0; i < 10; i++) expect((await attempt(user.email)).status).toBe(401);
    const blocked = await attempt(user.email);
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    // Someone else on the same (shared mobile) IP can still sign in.
    expect((await attempt('someone-else@example.com')).status).toBe(401);
  });

  it('limits password reset emails per address', async () => {
    const limited = makeApp({ rateLimits: true });
    const send = () =>
      request(limited).post('/api/v1/auth/forgot-password').send({ email: 'x@example.com' });
    for (let i = 0; i < 5; i++) expect((await send()).status).toBe(200);
    expect((await send()).status).toBe(429);
  });
});

describe('email verification', () => {
  it('confirms the email once with the emailed token', async () => {
    await register();
    const token = await lastEmailToken();

    const res = await request(app).post('/api/v1/auth/verify-email').send({ token });
    expect(res.status).toBe(200);
    expect(res.body.data.emailVerified).toBe(true);

    const again = await request(app).post('/api/v1/auth/verify-email').send({ token });
    expect(again.status).toBe(400);
    expect(again.body.error.details).toEqual([{ path: 'token', message: 'Invalid or expired' }]);
  });

  it('rejects an expired token and a made-up one', async () => {
    await register();
    const token = await lastEmailToken();
    await prisma.authToken.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await request(app).post('/api/v1/auth/verify-email').send({ token })).status).toBe(400);
    const fake = await request(app)
      .post('/api/v1/auth/verify-email')
      .send({ token: 'x'.repeat(43) });
    expect(fake.status).toBe(400);
  });

  it('does not accept a password-reset token', async () => {
    const user = await createUser();
    await request(app).post('/api/v1/auth/forgot-password').send({ email: user.email });
    const token = await lastEmailToken();
    expect((await request(app).post('/api/v1/auth/verify-email').send({ token })).status).toBe(400);
  });

  it('resends a fresh link (and the old one stops working), at most 3 per 15 minutes', async () => {
    const reg = await register();
    const header = `Bearer ${reg.body.data.accessToken}`;
    const first = await lastEmailToken();

    const resend = await request(app)
      .post('/api/v1/auth/verify-email/resend')
      .set('Authorization', header);
    expect(resend.body.data).toEqual({ alreadyVerified: false });
    const second = await lastEmailToken();
    expect(second).not.toBe(first);
    expect(
      (await request(app).post('/api/v1/auth/verify-email').send({ token: first })).status,
    ).toBe(400);

    await request(app).post('/api/v1/auth/verify-email/resend').set('Authorization', header);
    const fourth = await request(app)
      .post('/api/v1/auth/verify-email/resend')
      .set('Authorization', header);
    expect(fourth.status).toBe(429);

    expect(
      (
        await request(app)
          .post('/api/v1/auth/verify-email')
          .send({ token: await lastEmailToken() })
      ).status,
    ).toBe(200);
    const done = await request(app)
      .post('/api/v1/auth/verify-email/resend')
      .set('Authorization', header);
    expect(done.body.data).toEqual({ alreadyVerified: true });
  });
});

describe('forgot and reset password', () => {
  it('answers identically for registered and unknown emails', async () => {
    const user = await createUser();
    const known = await request(app)
      .post('/api/v1/auth/forgot-password')
      .send({ email: user.email });
    const unknown = await request(app)
      .post('/api/v1/auth/forgot-password')
      .send({ email: 'nobody@example.com' });
    expect(known.status).toBe(200);
    expect(unknown.body).toEqual(known.body);
    expect(testOutbox).toHaveLength(1);
    expect(testOutbox[0]?.text).toContain('http://localhost:3000/reset-password?token=');
  });

  it('sends no email to suspended accounts', async () => {
    const user = await createUser({ status: 'SUSPENDED' });
    await request(app).post('/api/v1/auth/forgot-password').send({ email: user.email });
    expect(testOutbox).toHaveLength(0);
  });

  it('sends staff to the admin site', async () => {
    const staff = await createUser({ role: 'ORDER_MANAGER' });
    await request(app).post('/api/v1/auth/forgot-password').send({ email: staff.email });
    expect(testOutbox[0]?.text).toContain('http://localhost:5173/reset-password?token=');
  });

  it('sets the new password once and signs out every device', async () => {
    const { user, cookie } = await customerAuth(app);
    await request(app).post('/api/v1/auth/forgot-password').send({ email: user.email });
    const token = await lastEmailToken();

    const res = await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token, password: 'Brandnew-2026' });
    expect(res.status).toBe(200);

    expect((await login(user.email)).status).toBe(401);
    expect((await login(user.email, 'Brandnew-2026')).status).toBe(200);
    expect((await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie)).status).toBe(
      401,
    );

    const reuse = await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token, password: 'Another-2026' });
    expect(reuse.status).toBe(400);
  });

  it('only the newest reset link works', async () => {
    const user = await createUser();
    await request(app).post('/api/v1/auth/forgot-password').send({ email: user.email });
    const older = await lastEmailToken();
    await request(app).post('/api/v1/auth/forgot-password').send({ email: user.email });
    const newer = await lastEmailToken();
    const res = await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token: older, password: 'Brandnew-2026' });
    expect(res.status).toBe(400);
    expect(
      (
        await request(app)
          .post('/api/v1/auth/reset-password')
          .send({ token: newer, password: 'Brandnew-2026' })
      ).status,
    ).toBe(200);
  });

  it('validates the new password', async () => {
    const res = await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token: 'x'.repeat(43), password: '123' });
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toBe('password');
  });
});

describe('own account', () => {
  it('requires a token', async () => {
    expect((await request(app).get('/api/v1/auth/me')).status).toBe(401);
    const bad = await request(app).get('/api/v1/auth/me').set('Authorization', 'Bearer nonsense');
    expect(bad.status).toBe(401);
    expect(bad.body.error.code).toBe('UNAUTHORIZED');
  });

  it('returns and updates the profile', async () => {
    const { header } = await customerAuth(app);
    const res = await request(app)
      .patch('/api/v1/auth/me')
      .set('Authorization', header)
      .send({ fullName: 'Otieno Ouma', phone: '0733 111 222' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ fullName: 'Otieno Ouma', phone: '254733111222' });

    const me = await request(app).get('/api/v1/auth/me').set('Authorization', header);
    expect(me.body.data.fullName).toBe('Otieno Ouma');
  });

  it('refuses a phone number another account uses', async () => {
    await createUser({ phone: '254711000111' });
    const { header } = await customerAuth(app);
    const res = await request(app)
      .patch('/api/v1/auth/me')
      .set('Authorization', header)
      .send({ phone: '0711000111' });
    expect(res.status).toBe(409);
  });

  it('changing the email needs the password and re-confirmation', async () => {
    const { header } = await customerAuth(app);
    const noPassword = await request(app)
      .patch('/api/v1/auth/me')
      .set('Authorization', header)
      .send({ email: 'new@example.com' });
    expect(noPassword.status).toBe(400);
    expect(noPassword.body.error.details[0].path).toBe('currentPassword');

    const res = await request(app)
      .patch('/api/v1/auth/me')
      .set('Authorization', header)
      .send({ email: 'New@Example.com', currentPassword: PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ email: 'new@example.com', emailVerified: false });
    expect(testOutbox.at(-1)?.to).toBe('new@example.com');
  });

  it('rejects an empty update and role changes', async () => {
    const { header } = await customerAuth(app);
    expect(
      (await request(app).patch('/api/v1/auth/me').set('Authorization', header).send({})).status,
    ).toBe(400);
    const role = await request(app)
      .patch('/api/v1/auth/me')
      .set('Authorization', header)
      .send({ role: 'SUPER_ADMIN' });
    expect(role.status).toBe(400);
  });
});

describe('PATCH /auth/me/password', () => {
  it('needs the current password', async () => {
    const { header } = await customerAuth(app);
    const res = await request(app)
      .patch('/api/v1/auth/me/password')
      .set('Authorization', header)
      .send({ currentPassword: 'wrong-pass-1', newPassword: 'Brandnew-2026' });
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toBe('currentPassword');
  });

  it('keeps this device signed in and signs out the others', async () => {
    const { user, header, cookie } = await customerAuth(app);
    const other = storefrontCookie(await login(user.email))!;

    const res = await request(app)
      .patch('/api/v1/auth/me/password')
      .set('Authorization', header)
      .send({ currentPassword: PASSWORD, newPassword: 'Brandnew-2026' });
    expect(res.status).toBe(200);

    expect((await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie)).status).toBe(
      200,
    );
    expect((await request(app).post('/api/v1/auth/refresh').set('Cookie', other)).status).toBe(401);
    expect((await login(user.email, 'Brandnew-2026')).status).toBe(200);
  });

  it('rejects reusing the current password', async () => {
    const { header } = await customerAuth(app);
    const res = await request(app)
      .patch('/api/v1/auth/me/password')
      .set('Authorization', header)
      .send({ currentPassword: PASSWORD, newPassword: PASSWORD });
    expect(res.status).toBe(400);
  });
});
