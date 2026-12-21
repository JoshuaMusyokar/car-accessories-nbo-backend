import { z } from 'zod';
import { CART } from '../../config/constants.ts';
import { entityId } from '../categories/categories.schema.ts';
import { couponCode } from '../coupons/coupons.schema.ts';

const quantity = z.number().int().min(1).max(CART.maxQuantity);

export const addItemBody = z
  .object({
    productId: entityId,
    /** Added to any quantity already in the cart. */
    quantity: quantity.default(1),
  })
  .strict();

export const setQuantityBody = z.object({ quantity }).strict();

export const itemParams = z.object({ productId: entityId });

export const applyCouponBody = z.object({ code: couponCode }).strict();

export type AddItemBody = z.infer<typeof addItemBody>;
export type SetQuantityBody = z.infer<typeof setQuantityBody>;
export type ApplyCouponBody = z.infer<typeof applyCouponBody>;
