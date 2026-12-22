import { z } from 'zod';
import { paginationQuery } from '../../utils/pagination.ts';
import { isoDateTime, moneyField, nullableText, queryBoolean } from '../../utils/zod.ts';

export const couponType = z.enum(['PERCENTAGE', 'FIXED_AMOUNT', 'FREE_DELIVERY']);

export const couponCode = z
  .string()
  .trim()
  .toUpperCase()
  .min(3)
  .max(30)
  .regex(/^[A-Z0-9_-]+$/, 'Letters, numbers, dashes and underscores only');

const fields = {
  code: couponCode,
  description: nullableText(200).optional(),
  type: couponType,
  /** Percent (1–100) for PERCENTAGE, KES for FIXED_AMOUNT; not used for FREE_DELIVERY. */
  value: moneyField.optional(),
  /** Minimum item subtotal in KES. */
  minSubtotal: moneyField.nullable().optional(),
  /** Cap in KES for PERCENTAGE coupons. */
  maxDiscount: moneyField.nullable().optional(),
  startsAt: isoDateTime.nullable().optional(),
  endsAt: isoDateTime.nullable().optional(),
  /** Total uses across all customers. */
  usageLimit: z.number().int().min(1).max(1_000_000).nullable().optional(),
  /** Uses per signed-in customer (a limit means guests must sign in). */
  perCustomerLimit: z.number().int().min(1).max(1000).nullable().optional(),
  isActive: z.boolean().optional(),
};

type CouponShape = {
  type?: z.infer<typeof couponType>;
  value?: number;
  maxDiscount?: number | null;
  startsAt?: Date | null;
  endsAt?: Date | null;
};

/** Type-specific rules; applied to the merged result on update. */
export function couponProblems(c: CouponShape): { path: string; message: string }[] {
  const problems: { path: string; message: string }[] = [];
  if (c.type === 'PERCENTAGE' && !(c.value != null && c.value > 0 && c.value <= 100)) {
    problems.push({ path: 'value', message: 'Percentage must be between 1 and 100' });
  }
  if (c.type === 'FIXED_AMOUNT' && !(c.value != null && c.value > 0)) {
    problems.push({ path: 'value', message: 'Amount must be more than 0' });
  }
  if (c.type !== 'PERCENTAGE' && c.maxDiscount != null) {
    problems.push({ path: 'maxDiscount', message: 'Only percentage coupons have a cap' });
  }
  if (c.startsAt && c.endsAt && c.endsAt <= c.startsAt) {
    problems.push({ path: 'endsAt', message: 'Must be after the start' });
  }
  return problems;
}

const withRules = <T extends z.ZodType<CouponShape>>(schema: T) =>
  schema.superRefine((value, ctx) => {
    if (value.type === undefined) return; // partial update: checked in the service
    for (const p of couponProblems(value))
      ctx.addIssue({ code: 'custom', path: [p.path], message: p.message });
  });

export const createCouponBody = withRules(z.object(fields).strict());

export const updateCouponBody = withRules(
  z
    .object({
      ...fields,
      code: fields.code.optional(),
      type: fields.type.optional(),
    })
    .strict()
    .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'Nothing to update' }),
);

export const listCouponsQuery = paginationQuery.extend({
  q: z.string().trim().max(50).optional(),
  active: queryBoolean.optional(),
});

export type CreateCouponBody = z.infer<typeof createCouponBody>;
export type UpdateCouponBody = z.infer<typeof updateCouponBody>;
export type ListCouponsQuery = z.infer<typeof listCouponsQuery>;
