import type { Coupon } from '../../generated/prisma/client.ts';
import { toMoney } from '../../utils/money.ts';

export interface AdminCouponDto {
  id: string;
  code: string;
  description: string | null;
  type: Coupon['type'];
  value: number;
  minSubtotal: number | null;
  maxDiscount: number | null;
  startsAt: string | null;
  endsAt: string | null;
  usageLimit: number | null;
  perCustomerLimit: number | null;
  usedCount: number;
  isActive: boolean;
  /** Total discount given on orders (KES). */
  totalDiscount: number;
  createdAt: string;
  updatedAt: string;
}

export function toAdminCoupon(c: Coupon, totalDiscount = 0): AdminCouponDto {
  return {
    id: c.id,
    code: c.code,
    description: c.description,
    type: c.type,
    value: toMoney(c.value) ?? 0,
    minSubtotal: toMoney(c.minSubtotal),
    maxDiscount: toMoney(c.maxDiscount),
    startsAt: c.startsAt?.toISOString() ?? null,
    endsAt: c.endsAt?.toISOString() ?? null,
    usageLimit: c.usageLimit,
    perCustomerLimit: c.perCustomerLimit,
    usedCount: c.usedCount,
    isActive: c.isActive,
    totalDiscount,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
  };
}
