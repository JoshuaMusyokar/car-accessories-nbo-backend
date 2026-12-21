import { z } from 'zod';
import { CATALOG } from '../../config/constants.ts';
import { paginationQuery } from '../../utils/pagination.ts';
import { isoDateTime, moneyField, nullableText, queryBoolean, queryList } from '../../utils/zod.ts';
import { entityId, slugField } from '../categories/categories.schema.ts';

export const productStatus = z.enum(['DRAFT', 'ACTIVE', 'INACTIVE', 'ARCHIVED']);
export const stockStatusEnum = z.enum(['IN_STOCK', 'LOW_STOCK', 'OUT_OF_STOCK']);

export const publicSorts = [
  'relevance',
  'newest',
  'price_asc',
  'price_desc',
  'popular',
  'rating',
  'name_asc',
] as const;
export const adminSorts = [...publicSorts, 'updated', 'stock_asc', 'stock_desc'] as const;
export type ProductSort = (typeof adminSorts)[number];

const searchText = z.string().trim().min(1).max(100);
const year = z.coerce.number().int().min(1950).max(2100);
const price = z.coerce.number().min(0).max(99_999_999);

const vehicleRules = <T extends { make?: unknown; model?: unknown; year?: unknown }>(v: T) =>
  v.make !== undefined || (v.model === undefined && v.year === undefined);
const priceRange = <T extends { minPrice?: number; maxPrice?: number }>(v: T) =>
  v.minPrice === undefined || v.maxPrice === undefined || v.minPrice <= v.maxPrice;

export const publicProductsQuery = paginationQuery
  .extend({
    /** Name, SKU or brand; every word must match. */
    q: searchText.optional(),
    /** Category slug; includes its subcategories. */
    category: slugField.optional(),
    /** One or more brand slugs (comma-separated). */
    brand: queryList.pipe(z.array(slugField).max(20)).optional(),
    /** Vehicle make slug: products that fit it (universal products always match). */
    make: slugField.optional(),
    /** Model slug within the make. */
    model: slugField.optional(),
    year: year.optional(),
    /** On the price customers pay now (sale price when on sale). */
    minPrice: price.optional(),
    maxPrice: price.optional(),
    onSale: queryBoolean.optional(),
    inStock: queryBoolean.optional(),
    featured: queryBoolean.optional(),
    bestSeller: queryBoolean.optional(),
    /** Default: `relevance` with `q`, otherwise `newest`. Out-of-stock products always come last. */
    sort: z.enum(publicSorts).optional(),
  })
  .refine(vehicleRules, { message: 'Choose a make first', path: ['make'] })
  .refine(priceRange, { message: 'minPrice must not exceed maxPrice', path: ['minPrice'] });

export const suggestQuery = z.object({ q: z.string().trim().min(2).max(100) });

export const adminProductsQuery = paginationQuery.extend({
  /** Name, SKU or brand. */
  q: searchText.optional(),
  /** One or more statuses (comma-separated). Default: every status except ARCHIVED. */
  status: queryList.pipe(z.array(productStatus)).optional(),
  /** Category id; includes subcategories. */
  categoryId: entityId.optional(),
  brandId: entityId.optional(),
  /** One or more of IN_STOCK, LOW_STOCK, OUT_OF_STOCK. */
  stock: queryList.pipe(z.array(stockStatusEnum)).optional(),
  onSale: queryBoolean.optional(),
  featured: queryBoolean.optional(),
  bestSeller: queryBoolean.optional(),
  sort: z.enum(adminSorts).optional(),
});

export const lowStockQuery = paginationQuery;

const sku = z
  .string()
  .trim()
  .toUpperCase()
  .min(2)
  .max(64)
  .regex(/^[A-Z0-9][A-Z0-9._/-]*$/, 'Letters, numbers, dots, dashes and slashes only');

const fitment = z
  .object({
    makeId: entityId,
    /** Omit or null: every model of the make. */
    modelId: entityId.nullable().optional(),
    yearFrom: year.nullable().optional(),
    yearTo: year.nullable().optional(),
    notes: nullableText(200).optional(),
  })
  .strict()
  .refine((f) => f.yearFrom == null || f.yearTo == null || f.yearFrom <= f.yearTo, {
    message: 'yearFrom must not be after yearTo',
    path: ['yearFrom'],
  });

const spec = z
  .object({ label: z.string().trim().min(1).max(60), value: z.string().trim().min(1).max(300) })
  .strict();

const productFields = {
  name: z.string().trim().min(2).max(150),
  sku,
  /** Generated from the name when omitted. Not changed when the name changes (keeps links working). */
  slug: slugField.optional(),
  shortDescription: nullableText(300).optional(),
  description: nullableText(10_000).optional(),
  price: moneyField.refine((v) => v > 0, 'Must be more than 0'),
  /** Sale price, below `price`. Active between the optional start and end. */
  discountPrice: moneyField.nullable().optional(),
  discountStartsAt: isoDateTime.nullable().optional(),
  discountEndsAt: isoDateTime.nullable().optional(),
  /** Admin only, for margin reports. */
  costPrice: moneyField.nullable().optional(),
  categoryId: entityId,
  brandId: entityId.nullable().optional(),
  /** Null: use the store default. */
  lowStockThreshold: z.number().int().min(0).max(100_000).nullable().optional(),
  status: productStatus.optional(),
  isFeatured: z.boolean().optional(),
  isBestSeller: z.boolean().optional(),
  /** Card ribbon, e.g. "Hot Deal". */
  badge: nullableText(30).optional(),
  /** Fits every vehicle. Defaults to true when no fitments are given. */
  isUniversal: z.boolean().optional(),
  /** Replaces all fitments when sent on update. */
  fitments: z.array(fitment).max(100).optional(),
  specs: z.array(spec).max(40).optional(),
  weightGrams: z.number().int().min(1).max(200_000).nullable().optional(),
  metaTitle: nullableText(70).optional(),
  metaDescription: nullableText(170).optional(),
};

const discountRules = (v: {
  price?: number;
  discountPrice?: number | null;
  discountStartsAt?: Date | null;
  discountEndsAt?: Date | null;
}) =>
  !(
    v.discountStartsAt &&
    v.discountEndsAt &&
    v.discountEndsAt.getTime() <= v.discountStartsAt.getTime()
  );

export const createProductBody = z
  .object({
    ...productFields,
    /** Opening stock, recorded in the stock ledger. Later changes go through inventory adjustments. */
    stockQuantity: z.number().int().min(0).max(1_000_000).optional(),
  })
  .strict()
  .refine((v) => v.discountPrice == null || v.discountPrice < v.price, {
    message: 'Sale price must be below the regular price',
    path: ['discountPrice'],
  })
  .refine(discountRules, {
    message: 'The sale must end after it starts',
    path: ['discountEndsAt'],
  });

const optionalFields = Object.fromEntries(
  Object.entries(productFields).map(([key, schema]) => [key, schema.optional()]),
) as { [K in keyof typeof productFields]: z.ZodOptional<(typeof productFields)[K]> };

/** Stock is not editable here: use inventory adjustments so every change is in the ledger. */
export const updateProductBody = z
  .object(optionalFields)
  .strict()
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'Nothing to update' })
  .refine(discountRules, {
    message: 'The sale must end after it starts',
    path: ['discountEndsAt'],
  });

export const deleteProductQuery = z.object({
  /** Permanently delete (Admin/Super Admin, never-ordered products only). Default: archive. */
  hard: queryBoolean.optional(),
});

const ids = z
  .array(entityId)
  .min(1)
  .max(CATALOG.maxBulkIds)
  .refine((list) => new Set(list).size === list.length, 'Duplicate ids');

const simpleAction = <A extends string>(action: A) =>
  z.object({ action: z.literal(action), ids }).strict();

export const bulkProductsBody = z.discriminatedUnion('action', [
  simpleAction('activate'),
  simpleAction('deactivate'),
  simpleAction('draft'),
  simpleAction('archive'),
  simpleAction('feature'),
  simpleAction('unfeature'),
  simpleAction('markBestSeller'),
  simpleAction('unmarkBestSeller'),
  simpleAction('clearDiscount'),
  z.object({ action: z.literal('setCategory'), ids, categoryId: entityId }).strict(),
  z.object({ action: z.literal('setBrand'), ids, brandId: entityId.nullable() }).strict(),
  z
    .object({
      action: z.literal('applyDiscount'),
      ids,
      /** Whole percent off the regular price; sale prices are rounded to whole shillings. */
      percent: z.number().int().min(1).max(90),
      startsAt: isoDateTime.nullable().optional(),
      endsAt: isoDateTime.nullable().optional(),
    })
    .strict()
    .refine((v) => !(v.startsAt && v.endsAt && v.endsAt <= v.startsAt), {
      message: 'The sale must end after it starts',
      path: ['endsAt'],
    }),
]);

export type PublicProductsQuery = z.infer<typeof publicProductsQuery>;
export type SuggestQuery = z.infer<typeof suggestQuery>;
export type AdminProductsQuery = z.infer<typeof adminProductsQuery>;
export type CreateProductBody = z.infer<typeof createProductBody>;
export type UpdateProductBody = z.infer<typeof updateProductBody>;
export type DeleteProductQuery = z.infer<typeof deleteProductQuery>;
export type BulkProductsBody = z.infer<typeof bulkProductsBody>;
export type FitmentInput = z.infer<typeof fitment>;
