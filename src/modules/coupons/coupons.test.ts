import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetDb } from '../../../tests/helpers/db.ts';
import { createCoupon } from '../../../tests/helpers/factories.ts';
import { makeApp, staffAuth } from '../../../tests/helpers/http.ts';
import type { Coupon } from '../../generated/prisma/client.ts';
import { Prisma } from '../../generated/prisma/client.ts';
import { prisma } from '../../lib/prisma.ts';
import { evaluateCoupon, type CouponContext } from './coupons.rules.ts';

const app = makeApp();
beforeEach(resetDb);

const now = new Date('2026-12-21T12:00:00Z');
const coupon = (over: Partial<Coupon> = {}): Coupon => ({
  id: 'c1',
  code: 'SAVE10',
  description: null,
  type: 'PERCENTAGE',
  value: new Prisma.Decimal(10),
  minSubtotal: null,
  maxDiscount: null,
  startsAt: null,
  endsAt: null,
  usageLimit: null,
  perCustomerLimit: null,
  usedCount: 0,
  isActive: true,
  createdAt: now,
  updatedAt: now,
  ...over,
});
const ctx = (over: Partial<CouponContext> = {}): CouponContext => ({
  subtotalCents: 500_000,
  now,
  userId: 'u1',
  customerRedemptions: 0,
  ...over,
});

describe('coupon rules', () => {
  it('computes percentage, capped, fixed and free-delivery discounts', () => {
    expect(evaluateCoupon(coupon(), ctx())).toEqual({
      ok: true,
      discountCents: 50_000,
      freeDelivery: false,
    });
    expect(evaluateCoupon(coupon({ maxDiscount: new Prisma.Decimal(300) }), ctx())).toMatchObject({
      discountCents: 30_000,
    });
    expect(
      evaluateCoupon(coupon({ type: 'FIXED_AMOUNT', value: new Prisma.Decimal(8000) }), ctx()),
    ).toMatchObject({ discountCents: 500_000 }); // never more than the items
    expect(
      evaluateCoupon(coupon({ type: 'FREE_DELIVERY', value: new Prisma.Decimal(0) }), ctx()),
    ).toEqual({
      ok: true,
      discountCents: 0,
      freeDelivery: true,
    });
    expect(
      evaluateCoupon(coupon({ value: new Prisma.Decimal(12.5) }), ctx({ subtotalCents: 99_999 })),
    ).toMatchObject({
      discountCents: 12_500, // 12.5% of 999.99 = 124.99875 → 125.00
    });
  });

  it('explains why a coupon does not apply', () => {
    const reason = (c: Partial<Coupon>, x: Partial<CouponContext> = {}) => {
      const r = evaluateCoupon(coupon(c), ctx(x));
      return r.ok ? null : r.reason;
    };
    expect(reason({ isActive: false })).toContain('no longer active');
    expect(reason({ startsAt: new Date(now.getTime() + 1000) })).toContain('not active yet');
    expect(reason({ endsAt: now })).toContain('expired');
    expect(reason({ usageLimit: 5, usedCount: 5 })).toContain('fully used');
    expect(reason({ perCustomerLimit: 1 }, { userId: null })).toContain('Sign in');
    expect(reason({ perCustomerLimit: 1 }, { customerRedemptions: 1 })).toContain('already used');
    expect(reason({ minSubtotal: new Prisma.Decimal(10_000) })).toBe(
      'Spend at least KSh 10,000 to use this coupon',
    );
    expect(reason({}, { subtotalCents: 0 })).toContain('Add items');
    expect(reason({ usageLimit: 5, usedCount: 4 })).toBeNull();
  });
});

describe('/admin/coupons', () => {
  it('creates coupons with type-specific validation', async () => {
    const { header } = await staffAuth(app, 'ADMIN');
    const post = (body: object) =>
      request(app).post('/api/v1/admin/coupons').set('Authorization', header).send(body);

    const res = await post({
      code: ' welcome10 ',
      type: 'PERCENTAGE',
      value: 10,
      maxDiscount: 1000,
      minSubtotal: 2000,
    });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      code: 'WELCOME10',
      value: 10,
      maxDiscount: 1000,
      usedCount: 0,
      isActive: true,
    });

    expect((await post({ code: 'WELCOME10', type: 'FIXED_AMOUNT', value: 500 })).status).toBe(409);
    expect((await post({ code: 'BIG', type: 'PERCENTAGE', value: 150 })).status).toBe(400);
    expect((await post({ code: 'NOVALUE', type: 'FIXED_AMOUNT' })).status).toBe(400);
    expect(
      (await post({ code: 'CAPPED', type: 'FIXED_AMOUNT', value: 100, maxDiscount: 50 })).status,
    ).toBe(400);
    expect((await post({ code: 'bad code!', type: 'FREE_DELIVERY' })).status).toBe(400);
    expect(
      (
        await post({
          code: 'WINDOW',
          type: 'FREE_DELIVERY',
          startsAt: '2026-12-24T00:00:00+03:00',
          endsAt: '2026-12-20T00:00:00+03:00',
        })
      ).status,
    ).toBe(400);
    expect((await post({ code: 'FREESHIP', type: 'FREE_DELIVERY' })).status).toBe(201);
  });

  it('validates updates against the stored coupon and protects used codes', async () => {
    const { header } = await staffAuth(app);
    const pct = await createCoupon({ code: 'PCT', type: 'PERCENTAGE', value: 10 });
    const used = await createCoupon({ code: 'USED', usedCount: 3 });
    const patch = (id: string, body: object) =>
      request(app).patch(`/api/v1/admin/coupons/${id}`).set('Authorization', header).send(body);

    expect((await patch(pct.id, { value: 120 })).status).toBe(400);
    expect((await patch(pct.id, { type: 'FIXED_AMOUNT', value: 750 })).body.data).toMatchObject({
      type: 'FIXED_AMOUNT',
      value: 750,
    });
    expect((await patch(used.id, { code: 'RENAMED' })).status).toBe(409);
    expect((await patch(used.id, { isActive: false })).body.data.isActive).toBe(false);
    expect(await prisma.auditLog.count({ where: { action: 'coupon.update' } })).toBe(2);

    const del = (id: string) =>
      request(app).delete(`/api/v1/admin/coupons/${id}`).set('Authorization', header);
    expect((await del(used.id)).status).toBe(409);
    expect((await del(pct.id)).status).toBe(204);
  });

  it('is for Super Admins and Admins only', async () => {
    for (const role of ['INVENTORY_MANAGER', 'ORDER_MANAGER'] as const) {
      const { header } = await staffAuth(app, role);
      expect(
        (await request(app).get('/api/v1/admin/coupons').set('Authorization', header)).status,
      ).toBe(403);
    }
  });
});
