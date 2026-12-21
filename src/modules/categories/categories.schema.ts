import { z } from 'zod';
import { slugSchemaPattern } from '../../utils/slug.ts';
import { nullableText } from '../../utils/zod.ts';

export const catalogStatus = z.enum(['ACTIVE', 'INACTIVE']);
export const entityId = z.string().trim().min(1).max(64);
export const slugField = z
  .string()
  .trim()
  .toLowerCase()
  .min(1)
  .max(80)
  .regex(slugSchemaPattern, 'Use lowercase letters, numbers and hyphens');

const categoryFields = {
  name: z.string().trim().min(2).max(80),
  /** Generated from the name when omitted. Changing it changes the storefront URL. */
  slug: slugField.optional(),
  description: nullableText(1000).optional(),
  /** Null or omitted for a top-level category. */
  parentId: entityId.nullable().optional(),
  status: catalogStatus.optional(),
  isFeatured: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(100_000).optional(),
  metaTitle: nullableText(70).optional(),
  metaDescription: nullableText(170).optional(),
};

export const createCategoryBody = z.object(categoryFields).strict();

export const updateCategoryBody = z
  .object({ ...categoryFields, name: categoryFields.name.optional() })
  .strict()
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'Nothing to update' });

export const reorderCategoriesBody = z
  .object({
    /** The parent whose children are being ordered; null for the top level. */
    parentId: entityId.nullable(),
    /** Every child of that parent, in the new order. */
    ids: z.array(entityId).min(1).max(200),
  })
  .strict();

export const deleteCategoryQuery = z.object({
  /** Move this category's products here first (a category with products cannot be deleted otherwise). */
  reassignTo: entityId.optional(),
});

export type CreateCategoryBody = z.infer<typeof createCategoryBody>;
export type UpdateCategoryBody = z.infer<typeof updateCategoryBody>;
export type ReorderCategoriesBody = z.infer<typeof reorderCategoriesBody>;
export type DeleteCategoryQuery = z.infer<typeof deleteCategoryQuery>;
