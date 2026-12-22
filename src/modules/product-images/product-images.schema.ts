import { z } from 'zod';
import { nullableText } from '../../utils/zod.ts';
import { entityId } from '../categories/categories.schema.ts';

export const productParam = z.object({ id: entityId });
export const imageParams = z.object({ id: entityId, imageId: entityId });

export const updateImageBody = z.object({ alt: nullableText(150) }).strict();

export const reorderImagesBody = z
  .object({
    /** Every image of the product, in the new order. */
    imageIds: z.array(entityId).min(1).max(50),
  })
  .strict();

export type UpdateImageBody = z.infer<typeof updateImageBody>;
export type ReorderImagesBody = z.infer<typeof reorderImagesBody>;
