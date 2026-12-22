import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetDb } from '../../../tests/helpers/db.ts';
import { createUser, PASSWORD } from '../../../tests/helpers/factories.ts';
import {
  adminCookie,
  customerAuth,
  makeApp,
  staffAuth,
  storefrontCookie,
} from '../../../tests/helpers/http.ts';
import { AUTH } from '../../config/constants.ts';
import { prisma } from '../../lib/prisma.ts';
import { pruneExpiredAuthData } from './session.service.ts';

const app = makeApp();
beforeEach(resetDb);

const refresh = (cookie?: string) => {
  const req = request(app).post('/api/v1/auth/refresh');
  return cookie ? req.set('Cookie', cookie) : req;
};

describe('refresh token rotation', () => {
  it('issues a new access token and a new refresh cookie each time', async () => {
    const { cookie } = await customerAuth(app);
    const res = await refresh(cookie);
    expect(res.status).toBe(200);
    expect(res.body.data.accessToken).toBeTypeOf('string');
    expect(res.body.data.user.role).toBe('CUSTOMER');
    const next = storefrontCookie(res);
    expect(next).toBeDefined();
    expect(next).not.toBe(cookie);
    expect((await refresh(next)).status).toBe(200);
  });

  it('stores only a hash of the refresh token', async () => {
    const { cookie } = await customerAuth(app);
    const raw = cookie.split('=')[1]!;
    const sessions = await prisma.session.findMany();
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.tokenHash).not.toContain(raw);
    expect(sessions[0]?.tokenHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('lets two tabs refresh with the same token at the same moment', async () => {
    const { cookie } = await customerAuth(app);
    const [a, b] = await Promise.all([refresh(cookie), refresh(cookie)]);
    expect([a.status, b.status]).toEqual([200, 200]);
  });

  it('treats a reused token after the grace period as theft and ends the whole family', async () => {
    const { cookie } = await customerAuth(app);
    const rotated = storefrontCookie(await refresh(cookie))!;

    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + AUTH.refreshReuseGraceMs + 1000 });
    try {
      const replay = await refresh(cookie);
      expect(replay.status).toBe(401);
      expect(replay.body.error.message).toContain('for your security');
    } finally {
      vi.useRealTimers();
    }
    // The legitimate newer token is revoked too: the attacker's copy and the owner's are both dead.
    expect((await refresh(rotated)).status).toBe(401);
  });

  it('clears the cookie when refresh fails', async () => {
    const res = await refresh('can_rt=made-up-token');
    expect(res.status).toBe(401);
    const cleared = (res.headers['set-cookie'] as unknown as string[]).find((c) =>
      c.startsWith('can_rt='),
    );
    expect(cleared).toMatch(/Expires=Thu, 01 Jan 1970/);
  });

  it('answers 401 without a cookie', async () => {
    const res = await refresh();
    expect(res.status).toBe(401);
    expect(res.body.error.message).toBe('Not signed in');
  });

  it('rejects an expired session', async () => {
    const { cookie } = await customerAuth(app);
    await prisma.session.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await refresh(cookie)).status).toBe(401);
  });

  it('extends the session on every refresh (sliding expiry)', async () => {
    const { cookie } = await customerAuth(app);
    await prisma.session.updateMany({ data: { expiresAt: new Date(Date.now() + 60_000) } });
    await refresh(cookie);
    const newest = await prisma.session.findFirstOrThrow({ orderBy: { createdAt: 'desc' } });
    expect(newest.expiresAt.getTime() - Date.now()).toBeGreaterThan(29 * 86_400_000);
  });

  it('stops working when the account is suspended', async () => {
    const { user, cookie } = await customerAuth(app);
    await prisma.user.update({ where: { id: user.id }, data: { status: 'SUSPENDED' } });
    expect((await refresh(cookie)).status).toBe(401);
  });
});

describe('logout', () => {
  it('revokes this device only', async () => {
    const { user, cookie } = await customerAuth(app);
    const other = storefrontCookie(
      await request(app)
        .post('/api/v1/auth/login')
        .send({ identifier: user.email, password: PASSWORD }),
    )!;
    const out = await request(app).post('/api/v1/auth/logout').set('Cookie', cookie);
    expect(out.status).toBe(200);
    expect((await refresh(cookie)).status).toBe(401);
    expect((await refresh(other)).status).toBe(200);
  });

  it('logout-all ends every session', async () => {
    const { user, header, cookie } = await customerAuth(app);
    const other = storefrontCookie(
      await request(app)
        .post('/api/v1/auth/login')
        .send({ identifier: user.email, password: PASSWORD }),
    )!;
    const res = await request(app).post('/api/v1/auth/logout-all').set('Authorization', header);
    expect(res.body.data).toEqual({ loggedOut: true, sessionsEnded: 2 });
    expect((await refresh(cookie)).status).toBe(401);
    expect((await refresh(other)).status).toBe(401);
  });

  it('is harmless without a cookie', async () => {
    expect((await request(app).post('/api/v1/auth/logout')).status).toBe(200);
  });
});

describe('storefront and admin sessions are separate', () => {
  it('uses a different cookie name and path for the admin', async () => {
    const user = await createUser({ role: 'ADMIN' });
    const res = await request(app)
      .post('/api/v1/admin/auth/login')
      .send({ identifier: user.email, password: PASSWORD });
    const cookie = (res.headers['set-cookie'] as unknown as string[]).find((c) =>
      c.startsWith('can_admin_rt='),
    );
    expect(cookie).toMatch(/Path=\/api\/v1\/admin\/auth/);
    expect(storefrontCookie(res)).toBeUndefined();
  });

  it('a storefront refresh token cannot be exchanged at the admin endpoint', async () => {
    const staff = await createUser({ role: 'ADMIN' });
    const store = await request(app)
      .post('/api/v1/auth/login')
      .send({ identifier: staff.email, password: PASSWORD });
    const raw = storefrontCookie(store)!.split('=')[1];
    const res = await request(app)
      .post('/api/v1/admin/auth/refresh')
      .set('Cookie', `can_admin_rt=${raw}`);
    expect(res.status).toBe(401);
  });

  it('admin refresh rotates the admin cookie', async () => {
    const { cookie } = await staffAuth(app);
    const res = await request(app).post('/api/v1/admin/auth/refresh').set('Cookie', cookie);
    expect(res.status).toBe(200);
    expect(adminCookie(res)).toBeDefined();
  });
});

describe('pruning', () => {
  it('deletes long-expired sessions and old tokens, keeping live ones', async () => {
    await customerAuth(app);
    const old = await createUser();
    await prisma.session.create({
      data: {
        userId: old.id,
        tokenHash: 'a'.repeat(64),
        familyId: 'f',
        expiresAt: new Date(Date.now() - 2 * 86_400_000),
      },
    });
    await prisma.authToken.create({
      data: {
        userId: old.id,
        type: 'PASSWORD_RESET',
        tokenHash: 'b'.repeat(64),
        expiresAt: new Date(Date.now() - 8 * 86_400_000),
      },
    });
    expect(await pruneExpiredAuthData()).toEqual({ sessions: 1, tokens: 1 });
    expect(await prisma.session.count()).toBe(1);
  });
});
