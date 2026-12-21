import { WISHLIST } from '../../config/constants.ts';
import { prisma } from '../../lib/prisma.ts';
import { badRequest, notFound } from '../../utils/api-error.ts';
import { loadCategoryIndex } from '../categories/categories.tree.ts';
import { getLowStockDefault } from '../inventory/inventory.stock.ts';
import { cardInclude, toCardDto, type ProductCardDto } from '../products/products.mapper.ts';

export interface WishlistItemDto {
  addedAt: string;
  product: ProductCardDto;
}

/**
 * Saved products as cards, newest first. Products no longer in the shop are
 * left out (and come back if they return), so the list never shows dead links.
 */
export async function listWishlist(userId: string): Promise<WishlistItemDto[]> {
  const [rows, index, lowStockDefault] = await Promise.all([
    prisma.wishlistItem.findMany({
      where: { userId, product: { status: 'ACTIVE' } },
      include: { product: { include: cardInclude } },
      orderBy: { createdAt: 'desc' },
    }),
    loadCategoryIndex(),
    getLowStockDefault(),
  ]);
  const ctx = { now: new Date(), lowStockDefault };
  return rows
    .filter((r) => index.isVisible(r.product.categoryId))
    .map((r) => ({ addedAt: r.createdAt.toISOString(), product: toCardDto(r.product, ctx) }));
}

/** Just the ids, for filling in heart icons across the shop with one small request. */
export async function wishlistIds(userId: string): Promise<string[]> {
  const rows = await prisma.wishlistItem.findMany({
    where: { userId },
    select: { productId: true },
    orderBy: { createdAt: 'desc' },
  });
  return rows.map((r) => r.productId);
}

async function assertListable(productIds: string[]): Promise<string[]> {
  const [products, index] = await Promise.all([
    prisma.product.findMany({
      where: { id: { in: productIds }, status: 'ACTIVE' },
      select: { id: true, categoryId: true },
    }),
    loadCategoryIndex(),
  ]);
  return products.filter((p) => index.isVisible(p.categoryId)).map((p) => p.id);
}

async function assertRoom(userId: string, adding: number) {
  const count = await prisma.wishlistItem.count({ where: { userId } });
  if (count + adding > WISHLIST.maxItems) {
    throw badRequest(`A wishlist can hold up to ${WISHLIST.maxItems} products`);
  }
}

/** Idempotent: saving a product twice keeps one entry. */
export async function addToWishlist(userId: string, productId: string): Promise<string[]> {
  if ((await assertListable([productId])).length === 0) throw notFound('Product');
  const exists = await prisma.wishlistItem.findUnique({
    where: { userId_productId: { userId, productId } },
  });
  if (!exists) {
    await assertRoom(userId, 1);
    await prisma.wishlistItem.createMany({ data: [{ userId, productId }], skipDuplicates: true });
  }
  return wishlistIds(userId);
}

export async function removeFromWishlist(userId: string, productId: string): Promise<string[]> {
  await prisma.wishlistItem.deleteMany({ where: { userId, productId } });
  return wishlistIds(userId);
}

/** Adds the products the shopper saved while signed out; unknown or hidden products are skipped. */
export async function mergeWishlist(userId: string, productIds: string[]): Promise<string[]> {
  const current = new Set(await wishlistIds(userId));
  const valid = (await assertListable([...new Set(productIds)])).filter((id) => !current.has(id));
  const room = WISHLIST.maxItems - current.size;
  if (valid.length && room > 0) {
    await prisma.wishlistItem.createMany({
      data: valid.slice(0, room).map((productId) => ({ userId, productId })),
      skipDuplicates: true,
    });
  }
  return wishlistIds(userId);
}
