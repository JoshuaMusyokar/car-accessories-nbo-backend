import { Prisma } from '../../generated/prisma/client.ts';
import type { ProductStatus } from '../../generated/prisma/enums.ts';
import { prisma } from '../../lib/prisma.ts';
import { discountActiveSql, effectivePriceSql, type StockStatus } from '../../utils/pricing.ts';
import type { ProductSort } from './products.schema.ts';

/**
 * Product listing SQL shared by the storefront and the admin. Raw SQL because
 * price filters and sorting must use the price customers actually pay (a sale
 * price inside its time window), which Prisma's query builder cannot express.
 * Returns ordered ids; callers load the rows with Prisma.
 */
export interface ProductSearch {
  now: Date;
  q?: string;
  statuses?: ProductStatus[];
  /** Allowed categories (already expanded to subcategories). An empty list matches nothing. */
  categoryIds?: string[];
  brandIds?: string[];
  fitment?: { makeId: string; modelId?: string; year?: number };
  minPrice?: number;
  maxPrice?: number;
  onSale?: boolean;
  inStock?: boolean;
  featured?: boolean;
  bestSeller?: boolean;
  stock?: StockStatus[];
  lowStockDefault: number;
  sort: ProductSort;
  /** Storefront: out-of-stock products after everything else. */
  inStockFirst?: boolean;
  skip: number;
  take: number;
}

/** Words of the search, with LIKE wildcards escaped. At most 5 words count. */
export function searchTerms(q: string): string[] {
  return q
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 5)
    .map((t) => `%${t.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
}

function whereSql(s: ProductSearch): Prisma.Sql {
  const conds: Prisma.Sql[] = [];
  const threshold = Prisma.sql`COALESCE(p."lowStockThreshold", ${s.lowStockDefault})`;

  if (s.statuses) conds.push(Prisma.sql`p."status"::text = ANY(${s.statuses})`);
  if (s.categoryIds) conds.push(Prisma.sql`p."categoryId" = ANY(${s.categoryIds})`);
  if (s.brandIds) conds.push(Prisma.sql`p."brandId" = ANY(${s.brandIds})`);
  if (s.q) {
    for (const term of searchTerms(s.q)) {
      conds.push(
        Prisma.sql`(p."name" ILIKE ${term} OR p."sku" ILIKE ${term} OR b."name" ILIKE ${term})`,
      );
    }
  }
  if (s.fitment) {
    const { makeId, modelId, year } = s.fitment;
    const model = modelId
      ? Prisma.sql`AND (f."modelId" IS NULL OR f."modelId" = ${modelId})`
      : Prisma.empty;
    const yearCond =
      year !== undefined
        ? Prisma.sql`AND (f."yearFrom" IS NULL OR f."yearFrom" <= ${year})
                     AND (f."yearTo" IS NULL OR f."yearTo" >= ${year})`
        : Prisma.empty;
    conds.push(Prisma.sql`(p."isUniversal" OR EXISTS (
      SELECT 1 FROM "ProductFitment" f
      WHERE f."productId" = p."id" AND f."makeId" = ${makeId} ${model} ${yearCond}))`);
  }
  const effective = effectivePriceSql(s.now);
  if (s.minPrice !== undefined) conds.push(Prisma.sql`${effective} >= ${s.minPrice}::numeric`);
  if (s.maxPrice !== undefined) conds.push(Prisma.sql`${effective} <= ${s.maxPrice}::numeric`);
  if (s.onSale !== undefined) {
    conds.push(s.onSale ? discountActiveSql(s.now) : Prisma.sql`NOT ${discountActiveSql(s.now)}`);
  }
  if (s.inStock) conds.push(Prisma.sql`p."stockQuantity" > 0`);
  if (s.featured !== undefined) conds.push(Prisma.sql`p."isFeatured" = ${s.featured}`);
  if (s.bestSeller !== undefined) conds.push(Prisma.sql`p."isBestSeller" = ${s.bestSeller}`);
  if (s.stock?.length) {
    const parts = s.stock.map((st) =>
      st === 'OUT_OF_STOCK'
        ? Prisma.sql`p."stockQuantity" <= 0`
        : st === 'LOW_STOCK'
          ? Prisma.sql`(p."stockQuantity" > 0 AND p."stockQuantity" <= ${threshold})`
          : Prisma.sql`p."stockQuantity" > ${threshold}`,
    );
    conds.push(Prisma.sql`(${Prisma.join(parts, ' OR ')})`);
  }
  return conds.length ? Prisma.sql`WHERE ${Prisma.join(conds, ' AND ')}` : Prisma.empty;
}

function orderSql(s: ProductSearch): Prisma.Sql {
  const effective = effectivePriceSql(s.now);
  const popular = Prisma.sql`p."soldCount" DESC, p."viewCount" DESC`;
  let order: Prisma.Sql;
  switch (s.sort) {
    case 'relevance':
      order = s.q
        ? Prisma.sql`GREATEST(similarity(p."name", ${s.q}), similarity(p."sku", ${s.q})) DESC, ${popular}`
        : popular;
      break;
    case 'newest':
      order = Prisma.sql`COALESCE(p."publishedAt", p."createdAt") DESC`;
      break;
    case 'price_asc':
      order = Prisma.sql`${effective} ASC`;
      break;
    case 'price_desc':
      order = Prisma.sql`${effective} DESC`;
      break;
    case 'popular':
      order = popular;
      break;
    case 'rating':
      order = Prisma.sql`p."ratingAverage" DESC, p."ratingCount" DESC`;
      break;
    case 'name_asc':
      order = Prisma.sql`p."name" ASC`;
      break;
    case 'updated':
      order = Prisma.sql`p."updatedAt" DESC`;
      break;
    case 'stock_asc':
      order = Prisma.sql`p."stockQuantity" ASC`;
      break;
    case 'stock_desc':
      order = Prisma.sql`p."stockQuantity" DESC`;
      break;
  }
  const first = s.inStockFirst ? Prisma.sql`(p."stockQuantity" <= 0) ASC, ` : Prisma.empty;
  return Prisma.sql`ORDER BY ${first}${order}, p."id" ASC`;
}

export async function searchProductIds(
  s: ProductSearch,
): Promise<{ ids: string[]; total: number }> {
  if (s.categoryIds?.length === 0 || s.brandIds?.length === 0) return { ids: [], total: 0 };
  const from = Prisma.sql`FROM "Product" p LEFT JOIN "Brand" b ON b."id" = p."brandId" ${whereSql(s)}`;
  const [rows, count] = await Promise.all([
    prisma.$queryRaw<
      { id: string }[]
    >`SELECT p."id" ${from} ${orderSql(s)} LIMIT ${s.take} OFFSET ${s.skip}`,
    prisma.$queryRaw<{ total: number }[]>`SELECT COUNT(*)::int AS "total" ${from}`,
  ]);
  return { ids: rows.map((r) => r.id), total: count[0]?.total ?? 0 };
}

/** Loads rows for ordered ids and keeps the order. */
export function inOrder<T extends { id: string }>(ids: string[], rows: T[]): T[] {
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.map((id) => byId.get(id)).filter((r): r is T => r !== undefined);
}
