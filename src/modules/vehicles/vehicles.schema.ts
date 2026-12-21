import { z } from 'zod';
import { queryBoolean } from '../../utils/zod.ts';
import { slugField } from '../categories/categories.schema.ts';

const makeFields = {
  name: z.string().trim().min(1).max(60),
  slug: slugField.optional(),
  isFeatured: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(100_000).optional(),
};

export const createMakeBody = z.object(makeFields).strict();
export const updateMakeBody = z
  .object({ ...makeFields, name: makeFields.name.optional() })
  .strict()
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'Nothing to update' });

const modelFields = {
  name: z.string().trim().min(1).max(60),
  slug: slugField.optional(),
};

export const createModelBody = z.object(modelFields).strict();
export const updateModelBody = z
  .object({ ...modelFields, name: modelFields.name.optional() })
  .strict()
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'Nothing to update' });

export const makesQuery = z.object({ featured: queryBoolean.optional() });
export const makeSlugParam = z.object({ slug: z.string().min(1).max(80) });

export type CreateMakeBody = z.infer<typeof createMakeBody>;
export type UpdateMakeBody = z.infer<typeof updateMakeBody>;
export type CreateModelBody = z.infer<typeof createModelBody>;
export type UpdateModelBody = z.infer<typeof updateModelBody>;
export type MakesQuery = z.infer<typeof makesQuery>;
