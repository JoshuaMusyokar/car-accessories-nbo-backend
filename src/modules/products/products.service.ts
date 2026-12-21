import { CATALOG } from '../../config/constants.ts';
import { Prisma, type Product } from '../../generated/prisma/client.ts';
import type { ProductStatus } from '../../generated/prisma/enums.ts';
import { audit, diff, type RequestContext } from '../../lib/audit.ts';
import { prisma, type Db } from '../../lib/prisma.ts';
import { copyImage, deleteImages, type StoredImage } from '../../lib/storage.ts';
import { badRequest, conflict, notFound } from '../../utils/api-error.ts';
import { toCents, toDecimal } from '../../utils/money.ts';
import { buildMeta, toSkipTake, type PageMeta } from '../../utils/pagination.ts';
import { ensureUniqueSlug, slugify } from '../../utils/slug.ts';
import { toCrumb } from '../categories/categories.mapper.ts';
import { loadCategoryIndex, type CategoryIndex } from '../categories/categories.tree.ts';
import { getLowStockDefault, recordStockChange } from '../inventory/inventory.stock.ts';
import {
  adminListInclude,
  cardInclude,
  detailInclude,
  toAdminDto,
  toAdminRowDto,
  toCardDto,
  toDetailDto,
  type AdminProductDto,
  type AdminProductRowDto,
  type MapContext,
  type ProductCardDto,
  type ProductDetailDto,
} from './products.mapper.ts';
import { inOrder, searchProductIds, type ProductSearch } from './products.query.ts';
import type {
  AdminProductsQuery,
  BulkProductsBody,
  CreateProductBody,
  DeleteProductQuery,
  FitmentInput,
  PublicProductsQuery,
  UpdateProductBody,
} from './products.schema.ts';

interface Page<T> {
  items: T[];
  meta: PageMeta;
}

async function mapContext(db: Db = prisma): Promise<MapContext> {
  return { now: new Date(), lowStockDefault: await getLowStockDefault(db) };
}

const isPublic = (p: Pick<Product, 'status' | 'categoryId'>, index: CategoryIndex) =>
  p.status === 'ACTIVE' && index.isVisible(p.categoryId);

async function loadCards(ids: string[], ctx: MapContext): Promise<ProductCardDto[]> {
  if (ids.length === 0) return [];
  const rows = await prisma.product.findMany({ where: { id: { in: ids } }, include: cardInclude });
  return inOrder(ids, rows).map((p) => toCardDto(p, ctx));
}

// ─── Storefront ──────────────────────────────────────────────────────────────

/** Resolves slugs to ids. Unknown slugs match nothing (an empty page, not an error). */
async function publicFilters(
  query: PublicProductsQuery,
  index: CategoryIndex,
): Promise<Pick<ProductSearch, 'categoryIds' | 'brandIds' | 'fitment'> | null> {
  let categoryIds = index.visibleIds();
  if (query.category) {
    const category = index.bySlug.get(query.category);
    if (!category || !index.isVisible(category.id)) return null;
    categoryIds = index.descendantIds(category.id).filter((id) => index.isVisible(id));
  }

  let brandIds: string[] | undefined;
  if (query.brand?.length) {
    const brands = await prisma.brand.findMany({
      where: { slug: { in: query.brand }, status: 'ACTIVE' },
      select: { id: true },
    });
    if (brands.length === 0) return null;
    brandIds = brands.map((b) => b.id);
  }

  let fitment: ProductSearch['fitment'];
  if (query.make) {
    const make = await prisma.vehicleMake.findUnique({
      where: { slug: query.make },
      select: { id: true },
    });
    if (!make) return null;
    let modelId: string | undefined;
    if (query.model) {
      const model = await prisma.vehicleModel.findUnique({
        where: { makeId_slug: { makeId: make.id, slug: query.model } },
        select: { id: true },
      });
      if (!model) return null;
      modelId = model.id;
    }
    fitment = { makeId: make.id, modelId, year: query.year };
  }
  return { categoryIds, brandIds, fitment };
}

export async function publicList(query: PublicProductsQuery): Promise<Page<ProductCardDto>> {
  const [index, ctx] = await Promise.all([loadCategoryIndex(), mapContext()]);
  const filters = await publicFilters(query, index);
  if (!filters) return { items: [], meta: buildMeta(query, 0) };

  const { ids, total } = await searchProductIds({
    ...filters,
    ...toSkipTake(query),
    now: ctx.now,
    lowStockDefault: ctx.lowStockDefault,
    statuses: ['ACTIVE'],
    q: query.q,
    minPrice: query.minPrice,
    maxPrice: query.maxPrice,
    onSale: query.onSale,
    inStock: query.inStock,
    featured: query.featured,
    bestSeller: query.bestSeller,
    sort: query.sort ?? (query.q ? 'relevance' : 'newest'),
    inStockFirst: true,
  });
  return { items: await loadCards(ids, ctx), meta: buildMeta(query, total) };
}

export interface SuggestDto {
  products: Pick<ProductCardDto, 'id' | 'name' | 'slug' | 'image' | 'price' | 'onSale'>[];
  categories: { name: string; slug: string }[];
}

/** Search-as-you-type on phones: a few products and matching categories. */
export async function suggest(q: string): Promise<SuggestDto> {
  const [index, ctx] = await Promise.all([loadCategoryIndex(), mapContext()]);
  const { ids } = await searchProductIds({
    now: ctx.now,
    lowStockDefault: ctx.lowStockDefault,
    statuses: ['ACTIVE'],
    categoryIds: index.visibleIds(),
    q,
    sort: 'relevance',
    inStockFirst: true,
    skip: 0,
    take: CATALOG.suggestLimit,
  });
  const needle = q.toLowerCase();
  const categories = [...index.byId.values()]
    .filter((c) => index.isVisible(c.id) && c.name.toLowerCase().includes(needle))
    .slice(0, 4)
    .map((c) => ({ name: c.name, slug: c.slug }));
  const products = (await loadCards(ids, ctx)).map((p) => ({
    id: p.id,
    name: p.name,
    slug: p.slug,
    image: p.image,
    price: p.price,
    onSale: p.onSale,
  }));
  return { products, categories };
}

export async function publicDetail(slug: string): Promise<ProductDetailDto> {
  const [index, ctx] = await Promise.all([loadCategoryIndex(), mapContext()]);
  const product = await prisma.product.findUnique({ where: { slug }, include: detailInclude });
  if (!product || !isPublic(product, index)) throw notFound('Product');
  return toDetailDto(product, index.ancestors(product.categoryId).map(toCrumb), ctx);
}

/**
 * Up to 8 products: same category first, then same brand, then the rest of the
 * parent category. In-stock and best-selling first.
 */
export async function related(slug: string): Promise<ProductCardDto[]> {
  const [index, ctx] = await Promise.all([loadCategoryIndex(), mapContext()]);
  const product = await prisma.product.findUnique({
    where: { slug },
    select: { id: true, status: true, categoryId: true, brandId: true },
  });
  if (!product || !isPublic(product, index)) throw notFound('Product');

  const visible = index.visibleIds();
  const parentId = index.byId.get(product.categoryId)?.parentId;
  const pools: Prisma.ProductWhereInput[] = [
    { categoryId: product.categoryId },
    ...(product.brandId ? [{ brandId: product.brandId }] : []),
    ...(parentId ? [{ categoryId: { in: index.descendantIds(parentId) } }] : []),
  ];
  const picked: string[] = [];
  for (const pool of pools) {
    if (picked.length >= CATALOG.relatedLimit) break;
    const rows = await prisma.product.findMany({
      where: {
        AND: [pool, { categoryId: { in: visible } }],
        status: 'ACTIVE',
        id: { notIn: [product.id, ...picked] },
      },
      select: { id: true, stockQuantity: true },
      orderBy: [{ soldCount: 'desc' }, { ratingAverage: 'desc' }, { id: 'asc' }],
      take: CATALOG.relatedLimit * 2,
    });
    rows.sort((a, b) => Number(a.stockQuantity <= 0) - Number(b.stockQuantity <= 0));
    picked.push(...rows.slice(0, CATALOG.relatedLimit - picked.length).map((r) => r.id));
  }
  return loadCards(picked, ctx);
}

const recentViews = new Map<string, number>();

/** Counts a product view, once per IP per 30 minutes (in memory; good enough for "popular"). */
export async function recordView(slug: string, ip: string | undefined): Promise<void> {
  const now = Date.now();
  const key = `${ip ?? '-'}|${slug}`;
  const last = recentViews.get(key);
  if (last && now - last < CATALOG.viewDebounceMs) return;
  if (recentViews.size > 50_000) {
    for (const [k, t] of recentViews) if (now - t >= CATALOG.viewDebounceMs) recentViews.delete(k);
    if (recentViews.size > 50_000) recentViews.clear();
  }
  recentViews.set(key, now);
  await prisma.product.updateMany({
    where: { slug, status: 'ACTIVE' },
    data: { viewCount: { increment: 1 } },
  });
}

// ─── Admin: reads ────────────────────────────────────────────────────────────

export async function adminList(query: AdminProductsQuery): Promise<Page<AdminProductRowDto>> {
  const ctx = await mapContext();
  let categoryIds: string[] | undefined;
  if (query.categoryId) {
    const index = await loadCategoryIndex();
    if (!index.byId.has(query.categoryId)) {
      throw badRequest('Category not found', [{ path: 'categoryId', message: 'Not found' }]);
    }
    categoryIds = index.descendantIds(query.categoryId);
  }
  const statuses: ProductStatus[] = query.status?.length
    ? query.status
    : ['DRAFT', 'ACTIVE', 'INACTIVE'];

  const { ids, total } = await searchProductIds({
    ...toSkipTake(query),
    now: ctx.now,
    lowStockDefault: ctx.lowStockDefault,
    statuses,
    categoryIds,
    brandIds: query.brandId ? [query.brandId] : undefined,
    q: query.q,
    stock: query.stock,
    onSale: query.onSale,
    featured: query.featured,
    bestSeller: query.bestSeller,
    sort: query.sort ?? (query.q ? 'relevance' : 'updated'),
  });
  const rows = ids.length
    ? await prisma.product.findMany({ where: { id: { in: ids } }, include: adminListInclude })
    : [];
  return {
    items: inOrder(ids, rows).map((p) => toAdminRowDto(p, ctx)),
    meta: buildMeta(query, total),
  };
}

/** Products at or below their alert level, emptiest first (archived ones excluded). */
export async function lowStock(query: { page: number; limit: number }) {
  return adminList({
    ...query,
    status: ['DRAFT', 'ACTIVE', 'INACTIVE'],
    stock: ['LOW_STOCK', 'OUT_OF_STOCK'],
    sort: 'stock_asc',
  });
}

export async function adminGet(id: string, db: Db = prisma): Promise<AdminProductDto> {
  const product = await db.product.findUnique({ where: { id }, include: detailInclude });
  if (!product) throw notFound('Product');
  const index = await loadCategoryIndex(db);
  return toAdminDto(
    product,
    index.ancestors(product.categoryId).map(toCrumb),
    await mapContext(db),
  );
}

// ─── Admin: writes ───────────────────────────────────────────────────────────

async function getProduct(db: Db, id: string): Promise<Product> {
  const product = await db.product.findUnique({ where: { id } });
  if (!product) throw notFound('Product');
  return product;
}

async function assertCategory(db: Db, categoryId: string) {
  if (!(await db.category.findUnique({ where: { id: categoryId }, select: { id: true } }))) {
    throw badRequest('Category not found', [{ path: 'categoryId', message: 'Not found' }]);
  }
}

async function assertBrand(db: Db, brandId: string | null | undefined) {
  if (!brandId) return;
  if (!(await db.brand.findUnique({ where: { id: brandId }, select: { id: true } }))) {
    throw badRequest('Brand not found', [{ path: 'brandId', message: 'Not found' }]);
  }
}

/** Every make exists, and every model belongs to its make. */
async function assertFitments(db: Db, fitments: FitmentInput[]) {
  if (fitments.length === 0) return;
  const makeIds = [...new Set(fitments.map((f) => f.makeId))];
  const modelIds = [...new Set(fitments.flatMap((f) => (f.modelId ? [f.modelId] : [])))];
  const [makes, models] = await Promise.all([
    db.vehicleMake.findMany({ where: { id: { in: makeIds } }, select: { id: true } }),
    db.vehicleModel.findMany({
      where: { id: { in: modelIds } },
      select: { id: true, makeId: true },
    }),
  ]);
  const makeSet = new Set(makes.map((m) => m.id));
  const modelMake = new Map(models.map((m) => [m.id, m.makeId]));
  for (const [i, f] of fitments.entries()) {
    if (!makeSet.has(f.makeId)) {
      throw badRequest('Vehicle make not found', [
        { path: `fitments.${i}.makeId`, message: 'Not found' },
      ]);
    }
    if (f.modelId && modelMake.get(f.modelId) !== f.makeId) {
      throw badRequest('This model does not belong to the chosen make', [
        { path: `fitments.${i}.modelId`, message: 'Not a model of this make' },
      ]);
    }
  }
}

const fitmentRows = (fitments: FitmentInput[]) =>
  fitments.map((f) => ({
    makeId: f.makeId,
    modelId: f.modelId ?? null,
    yearFrom: f.yearFrom ?? null,
    yearTo: f.yearTo ?? null,
    notes: f.notes ?? null,
  }));

async function assertSkuFree(db: Db, sku: string, exceptId?: string) {
  const clash = await db.product.findFirst({
    where: {
      sku: { equals: sku, mode: 'insensitive' },
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
    select: { id: true },
  });
  if (clash)
    throw conflict('A product with this SKU already exists', [
      { path: 'sku', message: 'Must be unique' },
    ]);
}

async function assertSlugFree(db: Db, slug: string, exceptId?: string) {
  const clash = await db.product.findFirst({
    where: { slug, ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { id: true },
  });
  if (clash)
    throw conflict('This slug is already used', [{ path: 'slug', message: 'Must be unique' }]);
}

const uniqueSlug = (db: Db, base: string) =>
  ensureUniqueSlug(base, async (s) => (await db.product.count({ where: { slug: s } })) > 0);

const money = (v: number | null | undefined) =>
  v === undefined ? undefined : v === null ? null : toDecimal(toCents(v));

/** Prisma data for the plain columns shared by create and update. */
function columns(body: UpdateProductBody): Prisma.ProductUncheckedUpdateInput {
  const { fitments: _f, specs, price, discountPrice, costPrice, ...rest } = body;
  return {
    ...rest,
    price: price === undefined ? undefined : toDecimal(toCents(price)),
    discountPrice: money(discountPrice),
    costPrice: money(costPrice),
    specs: specs === undefined ? undefined : specs.length ? specs : Prisma.DbNull,
  };
}

export async function createProduct(
  body: CreateProductBody,
  ctx: RequestContext,
): Promise<AdminProductDto> {
  const id = await prisma.$transaction(async (tx) => {
    await assertCategory(tx, body.categoryId);
    await assertBrand(tx, body.brandId);
    await assertFitments(tx, body.fitments ?? []);
    await assertSkuFree(tx, body.sku);
    if (body.slug) await assertSlugFree(tx, body.slug);

    const { stockQuantity = 0, fitments = [], ...rest } = body;
    const status = body.status ?? 'DRAFT';
    const product = await tx.product.create({
      data: {
        ...(columns(rest) as Prisma.ProductUncheckedCreateInput),
        name: body.name,
        sku: body.sku,
        categoryId: body.categoryId,
        price: toDecimal(toCents(body.price)),
        slug: body.slug ?? (await uniqueSlug(tx, body.name)),
        status,
        stockQuantity,
        isUniversal: body.isUniversal ?? fitments.length === 0,
        publishedAt: status === 'ACTIVE' ? new Date() : null,
        fitments: fitments.length ? { create: fitmentRows(fitments) } : undefined,
      },
    });
    if (stockQuantity > 0) {
      await recordStockChange(tx, {
        productId: product.id,
        type: 'RESTOCK',
        quantityChange: stockQuantity,
        quantityAfter: stockQuantity,
        reason: 'Opening stock',
        createdById: ctx.actorId,
      });
    }
    await audit(tx, ctx, {
      action: 'product.create',
      entityType: 'Product',
      entityId: product.id,
      changes: { name: product.name, sku: product.sku, status, price: body.price, stockQuantity },
    });
    return product.id;
  });
  return adminGet(id);
}

export async function updateProduct(
  id: string,
  body: UpdateProductBody,
  ctx: RequestContext,
): Promise<AdminProductDto> {
  await prisma.$transaction(async (tx) => {
    const before = await getProduct(tx, id);
    if (body.categoryId) await assertCategory(tx, body.categoryId);
    if (body.brandId) await assertBrand(tx, body.brandId);
    if (body.fitments) await assertFitments(tx, body.fitments);
    if (body.sku && body.sku !== before.sku) await assertSkuFree(tx, body.sku, id);
    if (body.slug && body.slug !== before.slug) await assertSlugFree(tx, body.slug, id);

    // Check the discount against the price it will sit next to, not just what was sent.
    const price = body.price ?? before.price;
    const discount = body.discountPrice === undefined ? before.discountPrice : body.discountPrice;
    if (discount != null && toCents(discount) >= toCents(price)) {
      throw badRequest('Sale price must be below the regular price', [
        {
          path: body.discountPrice === undefined ? 'price' : 'discountPrice',
          message: 'Sale price too high',
        },
      ]);
    }
    const starts =
      body.discountStartsAt === undefined ? before.discountStartsAt : body.discountStartsAt;
    const ends = body.discountEndsAt === undefined ? before.discountEndsAt : body.discountEndsAt;
    if (starts && ends && ends <= starts) {
      throw badRequest('The sale must end after it starts', [
        { path: 'discountEndsAt', message: 'Before start' },
      ]);
    }

    const data = columns(body);
    if (body.fitments && body.isUniversal === undefined)
      data.isUniversal = body.fitments.length === 0;
    if (body.status === 'ACTIVE' && !before.publishedAt) data.publishedAt = new Date();

    await tx.product.update({ where: { id }, data });
    if (body.fitments) {
      await tx.productFitment.deleteMany({ where: { productId: id } });
      if (body.fitments.length) {
        await tx.productFitment.createMany({
          data: fitmentRows(body.fitments).map((f) => ({ ...f, productId: id })),
        });
      }
    }
    const auditable = {
      ...data,
      specs: body.specs === undefined ? undefined : (body.specs ?? null),
    };
    const changes = diff(before, auditable as Partial<Product>) ?? { before: {}, after: {} };
    if (body.fitments) (changes.after as Record<string, unknown>).fitments = body.fitments.length;
    await audit(tx, ctx, {
      action: 'product.update',
      entityType: 'Product',
      entityId: id,
      changes: changes as unknown as Prisma.InputJsonValue,
    });
  });
  return adminGet(id);
}

/**
 * Archives by default (hidden from the shop, history kept). `hard` deletes
 * permanently, only for products that were never ordered.
 */
export async function deleteProduct(
  id: string,
  query: DeleteProductQuery,
  ctx: RequestContext,
): Promise<void> {
  if (!query.hard) {
    await prisma.$transaction(async (tx) => {
      const before = await getProduct(tx, id);
      if (before.status === 'ARCHIVED') return;
      await tx.product.update({ where: { id }, data: { status: 'ARCHIVED', isFeatured: false } });
      await audit(tx, ctx, {
        action: 'product.archive',
        entityType: 'Product',
        entityId: id,
        changes: { before: { status: before.status }, after: { status: 'ARCHIVED' } },
      });
    });
    return;
  }

  const images = await prisma.$transaction(async (tx) => {
    const product = await getProduct(tx, id);
    const ordered = await tx.orderItem.count({ where: { productId: id } });
    if (ordered > 0) {
      throw conflict('This product has been ordered, so it cannot be deleted. Archive it instead.');
    }
    const images = await tx.productImage.findMany({ where: { productId: id } });
    await tx.product.delete({ where: { id } });
    await audit(tx, ctx, {
      action: 'product.delete',
      entityType: 'Product',
      entityId: id,
      changes: { name: product.name, sku: product.sku },
    });
    return images;
  });
  await deleteImages(images.map((i) => i.url));
}

/** "-COPY", "-COPY-2", … */
async function uniqueSku(db: Db, sku: string): Promise<string> {
  const base = `${sku.slice(0, 56)}-COPY`;
  let candidate = base;
  for (
    let n = 2;
    await db.product.findFirst({ where: { sku: candidate }, select: { id: true } });
    n++
  ) {
    candidate = `${base}-${n}`;
  }
  return candidate;
}

/**
 * A draft copy (new SKU and slug, no stock, images copied): the quick way to
 * add another colour or size, since each variant is its own product.
 */
export async function duplicateProduct(id: string, ctx: RequestContext): Promise<AdminProductDto> {
  const source = await prisma.product.findUnique({
    where: { id },
    include: { images: { orderBy: { sortOrder: 'asc' } }, fitments: true },
  });
  if (!source) throw notFound('Product');

  const copies: (StoredImage & { alt: string | null; isPrimary: boolean; sortOrder: number })[] =
    [];
  try {
    for (const image of source.images) {
      copies.push({
        ...(await copyImage(image.url, 'products')),
        alt: image.alt,
        isPrimary: image.isPrimary,
        sortOrder: image.sortOrder,
      });
    }
    const newId = await prisma.$transaction(async (tx) => {
      const name = `${source.name} (copy)`.slice(0, 150);
      const product = await tx.product.create({
        data: {
          name,
          sku: await uniqueSku(tx, source.sku),
          slug: await uniqueSlug(tx, slugify(name)),
          shortDescription: source.shortDescription,
          description: source.description,
          price: source.price,
          discountPrice: source.discountPrice,
          discountStartsAt: source.discountStartsAt,
          discountEndsAt: source.discountEndsAt,
          costPrice: source.costPrice,
          categoryId: source.categoryId,
          brandId: source.brandId,
          lowStockThreshold: source.lowStockThreshold,
          status: 'DRAFT',
          badge: source.badge,
          isUniversal: source.isUniversal,
          specs: source.specs ?? Prisma.DbNull,
          weightGrams: source.weightGrams,
          metaTitle: source.metaTitle,
          metaDescription: source.metaDescription,
          fitments: {
            create: source.fitments.map(({ makeId, modelId, yearFrom, yearTo, notes }) => ({
              makeId,
              modelId,
              yearFrom,
              yearTo,
              notes,
            })),
          },
          images: { create: copies },
        },
      });
      await audit(tx, ctx, {
        action: 'product.duplicate',
        entityType: 'Product',
        entityId: product.id,
        changes: { sourceId: id, sku: product.sku },
      });
      return product.id;
    });
    return await adminGet(newId);
  } catch (err) {
    await deleteImages(copies.map((c) => c.url));
    throw err;
  }
}

export interface BulkResult {
  action: BulkProductsBody['action'];
  updated: number;
  /** Products left unchanged, with the reason (e.g. too cheap for the discount). */
  skipped: { id: string; reason: string }[];
}

/** One action on many products, all or nothing. */
export async function bulkUpdate(body: BulkProductsBody, ctx: RequestContext): Promise<BulkResult> {
  return prisma.$transaction(async (tx) => {
    const products = await tx.product.findMany({
      where: { id: { in: body.ids } },
      select: { id: true, price: true },
    });
    if (products.length !== body.ids.length) {
      const found = new Set(products.map((p) => p.id));
      throw notFound(`Product ${body.ids.filter((id) => !found.has(id)).join(', ')}`);
    }
    const where = { id: { in: body.ids } };
    const skipped: BulkResult['skipped'] = [];
    let updated = 0;
    const setStatus = async (status: ProductStatus) => {
      const extra = status === 'ARCHIVED' ? { isFeatured: false } : {};
      updated = (await tx.product.updateMany({ where, data: { status, ...extra } })).count;
      if (status === 'ACTIVE') {
        await tx.product.updateMany({
          where: { ...where, publishedAt: null },
          data: { publishedAt: new Date() },
        });
      }
    };
    const set = async (
      data: Prisma.ProductUpdateManyMutationInput | Prisma.ProductUncheckedUpdateManyInput,
    ) => {
      updated = (await tx.product.updateMany({ where, data })).count;
    };

    switch (body.action) {
      case 'activate':
        await setStatus('ACTIVE');
        break;
      case 'deactivate':
        await setStatus('INACTIVE');
        break;
      case 'draft':
        await setStatus('DRAFT');
        break;
      case 'archive':
        await setStatus('ARCHIVED');
        break;
      case 'feature':
        await set({ isFeatured: true });
        break;
      case 'unfeature':
        await set({ isFeatured: false });
        break;
      case 'markBestSeller':
        await set({ isBestSeller: true });
        break;
      case 'unmarkBestSeller':
        await set({ isBestSeller: false });
        break;
      case 'clearDiscount':
        await set({ discountPrice: null, discountStartsAt: null, discountEndsAt: null });
        break;
      case 'setCategory':
        await assertCategory(tx, body.categoryId);
        await set({ categoryId: body.categoryId });
        break;
      case 'setBrand':
        await assertBrand(tx, body.brandId);
        await set({ brandId: body.brandId });
        break;
      case 'applyDiscount':
        for (const p of products) {
          const regular = toCents(p.price);
          // Whole shillings: KES prices are not quoted in cents on the shop.
          const sale = Math.round((regular * (100 - body.percent)) / 100 / 100) * 100;
          if (sale <= 0 || sale >= regular) {
            skipped.push({ id: p.id, reason: 'Price too low for this discount' });
            continue;
          }
          await tx.product.update({
            where: { id: p.id },
            data: {
              discountPrice: toDecimal(sale),
              discountStartsAt: body.startsAt ?? null,
              discountEndsAt: body.endsAt ?? null,
            },
          });
          updated++;
        }
        break;
    }

    const { ids, action, ...params } = body;
    await audit(tx, ctx, {
      action: `product.bulk_${action}`,
      entityType: 'Product',
      changes: { ids, ...params, skipped: skipped.map((s) => s.id) } as Prisma.InputJsonValue,
    });
    return { action, updated, skipped };
  });
}
