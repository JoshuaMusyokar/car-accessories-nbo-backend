import type { Coupon } from '../../generated/prisma/client.ts';
import { prisma, type Db } from '../../lib/prisma.ts';
import { formatKes, percentOfCents, toCents } from '../../utils/money.ts';

/**
 * Whether a coupon applies and what it is worth. One rule for the cart preview
 * and (Phase 6) for checkout, where it is re-checked inside the order
 * transaction before usedCount is incremented.
 */
export type CouponResult =
  { ok: true; discountCents: number; freeDelivery: boolean } | { ok: false; reason: string };

export interface CouponContext {
  /** Subtotal of the items the coupon would apply to, in cents. */
  subtotalCents: number;
  now: Date;
  /** Null for guests. */
  userId: string | null;
  /** How many times this customer has already used the coupon. */
  customerRedemptions: number;
}

export const normalizeCode = (code: string) => code.trim().toUpperCase();

export function evaluateCoupon(c: Coupon, ctx: CouponContext): CouponResult {
  if (!c.isActive) return { ok: false, reason: 'This coupon is no longer active' };
  if (c.startsAt && c.startsAt > ctx.now)
    return { ok: false, reason: 'This coupon is not active yet' };
  if (c.endsAt && c.endsAt <= ctx.now) return { ok: false, reason: 'This coupon has expired' };
  if (c.usageLimit != null && c.usedCount >= c.usageLimit) {
    return { ok: false, reason: 'This coupon has been fully used' };
  }
  if (c.perCustomerLimit != null) {
    if (!ctx.userId) return { ok: false, reason: 'Sign in to use this coupon' };
    if (ctx.customerRedemptions >= c.perCustomerLimit) {
      return { ok: false, reason: 'You have already used this coupon' };
    }
  }
  if (c.minSubtotal != null && ctx.subtotalCents < toCents(c.minSubtotal)) {
    return {
      ok: false,
      reason: `Spend at least ${formatKes(toCents(c.minSubtotal))} to use this coupon`,
    };
  }
  if (ctx.subtotalCents <= 0) return { ok: false, reason: 'Add items to use this coupon' };

  let discountCents = 0;
  if (c.type === 'PERCENTAGE') {
    discountCents = percentOfCents(ctx.subtotalCents, c.value.toNumber());
    if (c.maxDiscount != null) discountCents = Math.min(discountCents, toCents(c.maxDiscount));
  } else if (c.type === 'FIXED_AMOUNT') {
    discountCents = toCents(c.value);
  }
  // Never more than the items cost.
  discountCents = Math.min(discountCents, ctx.subtotalCents);
  return { ok: true, discountCents, freeDelivery: c.type === 'FREE_DELIVERY' };
}

export async function customerRedemptions(
  db: Db,
  couponId: string,
  userId: string | null,
): Promise<number> {
  if (!userId) return 0;
  return db.couponRedemption.count({ where: { couponId, userId } });
}

export async function findCoupon(code: string, db: Db = prisma): Promise<Coupon | null> {
  return db.coupon.findUnique({ where: { code: normalizeCode(code) } });
}
