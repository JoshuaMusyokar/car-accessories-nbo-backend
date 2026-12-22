import { z } from 'zod';
import { WISHLIST } from '../../config/constants.ts';
import { entityId } from '../categories/categories.schema.ts';

export const productParam = z.object({ productId: entityId });

/** Hearts tapped while signed out (kept on the phone), added after sign-in. */
export const mergeWishlistBody = z
  .object({ productIds: z.array(entityId).min(1).max(WISHLIST.maxItems) })
  .strict();

export type MergeWishlistBody = z.infer<typeof mergeWishlistBody>;
