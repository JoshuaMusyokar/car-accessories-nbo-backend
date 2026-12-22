import { z } from 'zod';
import { nullableText, queryBoolean } from '../../utils/zod.ts';
import { catalogStatus, slugField } from '../categories/categories.schema.ts';

const brandFields = {
  name: z.string().trim().min(1).max(60),
  slug: slugField.optional(),
  description: nullableText(1000).optional(),
  status: catalogStatus.optional(),
  isFeatured: z.boolean().optional(),
};

export const createBrandBody = z.object(brandFields).strict();

export const updateBrandBody = z
  .object({ ...brandFields, name: brandFields.name.optional() })
  .strict()
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'Nothing to update' });

export const publicBrandsQuery = z.object({ featured: queryBoolean.optional() });

export const adminBrandsQuery = z.object({
  q: z.string().trim().max(100).optional(),
  status: catalogStatus.optional(),
});

export type CreateBrandBody = z.infer<typeof createBrandBody>;
export type UpdateBrandBody = z.infer<typeof updateBrandBody>;
export type PublicBrandsQuery = z.infer<typeof publicBrandsQuery>;
export type AdminBrandsQuery = z.infer<typeof adminBrandsQuery>;
