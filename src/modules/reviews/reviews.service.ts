import { ROLES } from '../../config/roles.ts';
import type { Prisma } from '../../generated/prisma/client.ts';
import { audit, type RequestContext } from '../../lib/audit.ts';
import { prisma, type Db, type Tx } from '../../lib/prisma.ts';
import { conflict, notFound } from '../../utils/api-error.ts';
import { buildMeta, toSkipTake, type PageMeta } from '../../utils/pagination.ts';
import { loadCategoryIndex } from '../categories/categories.tree.ts';
import {
  productSummarySelect,
  toAdminReview,
  toMyReview,
  toPublicReview,
  type AdminReviewDto,
  type MyReviewDto,
  type PublicReviewDto,
} from './reviews.mapper.ts';
import type {
  AdminReviewsQuery,
  CreateReviewBody,
  ModerateReviewBody,
  ProductReviewsQuery,
  ReplyReviewBody,
  UpdateReviewBody,
} from './reviews.schema.ts';

/**
 * Recomputes a product's rating from its approved reviews. The product row is
 * locked first, so two moderations at once cannot leave a stale average.
 */
export async function refreshRating(tx: Tx, productId: string): Promise<void> {
  await tx.$queryRaw`SELECT "id" FROM "Product" WHERE "id" = ${productId} FOR UPDATE`;
  await tx.$executeRaw`
    UPDATE "Product" p SET
      "ratingAverage" = COALESCE(s.avg, 0),
      "ratingCount" = s.count
    FROM (
      SELECT ROUND(AVG("rating")::numeric, 2) AS avg, COUNT(*)::int AS count
      FROM "Review" WHERE "productId" = ${productId} AND "status" = 'APPROVED'
    ) s
    WHERE p."id" = ${productId}`;
}

/** Shop-visible product (active, in a visible category), else 404. */
async function visibleProduct(db: Db, where: Prisma.ProductWhereUniqueInput) {
  const p = await db.product.findUnique({
    where,
    select: {
      id: true,
      name: true,
      status: true,
      categoryId: true,
      ratingAverage: true,
      ratingCount: true,
    },
  });
  if (!p || p.status !== 'ACTIVE' || !(await loadCategoryIndex(db)).isVisible(p.categoryId)) {
    throw notFound('Product');
  }
  return p;
}

// ─── Public ──────────────────────────────────────────────────────────────────

export interface ReviewSummaryDto {
  average: number;
  count: number;
  /** Approved reviews per star, "5" to "1". */
  distribution: Record<'1' | '2' | '3' | '4' | '5', number>;
}

const SORT: Record<ProductReviewsQuery['sort'], Prisma.ReviewOrderByWithRelationInput[]> = {
  newest: [{ createdAt: 'desc' }],
  highest: [{ rating: 'desc' }, { createdAt: 'desc' }],
  lowest: [{ rating: 'asc' }, { createdAt: 'desc' }],
};

export async function productReviews(
  slug: string,
  query: ProductReviewsQuery,
): Promise<{ items: PublicReviewDto[]; meta: PageMeta; summary: ReviewSummaryDto }> {
  const product = await visibleProduct(prisma, { slug });
  const approved = { productId: product.id, status: 'APPROVED' as const };
  const where: Prisma.ReviewWhereInput = { ...approved, rating: query.rating };
  const [rows, total, groups] = await Promise.all([
    prisma.review.findMany({
      where,
      include: { user: { select: { fullName: true } } },
      orderBy: SORT[query.sort],
      ...toSkipTake(query),
    }),
    prisma.review.count({ where }),
    prisma.review.groupBy({ by: ['rating'], where: approved, _count: { _all: true } }),
  ]);
  const distribution = { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0 };
  for (const g of groups)
    distribution[String(g.rating) as keyof typeof distribution] = g._count._all;
  return {
    items: rows.map(toPublicReview),
    meta: buildMeta(query, total),
    summary: {
      average: Number(product.ratingAverage),
      count: product.ratingCount,
      distribution,
    },
  };
}

// ─── Customer ────────────────────────────────────────────────────────────────

const myInclude = { product: { select: productSummarySelect } } as const;

/**
 * Any signed-in customer may review a product once; reviews wait for
 * moderation. A delivered order with the product marks it a verified purchase.
 */
export async function createReview(userId: string, body: CreateReviewBody): Promise<MyReviewDto> {
  const { review, productName } = await prisma.$transaction(async (tx) => {
    const product = await visibleProduct(tx, { id: body.productId });
    const existing = await tx.review.findUnique({
      where: { productId_userId: { productId: product.id, userId } },
      select: { id: true },
    });
    if (existing)
      throw conflict('You have already reviewed this product. Edit your review instead.');
    const purchase = await tx.order.findFirst({
      where: { userId, status: 'DELIVERED', items: { some: { productId: product.id } } },
      orderBy: { deliveredAt: 'desc' },
      select: { id: true },
    });
    const created = await tx.review.create({
      data: {
        productId: product.id,
        userId,
        rating: body.rating,
        title: body.title ?? null,
        comment: body.comment ?? null,
        orderId: purchase?.id ?? null,
        isVerifiedPurchase: purchase !== null,
      },
      include: myInclude,
    });
    return { review: created, productName: product.name };
  });
  await notifyModerators(review.id, productName, review.rating);
  return toMyReview(review);
}

async function notifyModerators(reviewId: string, productName: string, rating: number) {
  const staff = await prisma.user.findMany({
    where: { role: { in: [...ROLES.catalog] }, status: 'ACTIVE' },
    select: { id: true },
  });
  if (!staff.length) return;
  await prisma.notification.createMany({
    data: staff.map((u) => ({
      userId: u.id,
      type: 'NEW_REVIEW' as const,
      title: `New ${rating}★ review to approve`,
      body: productName,
      link: `/reviews?status=PENDING`,
      data: { reviewId },
    })),
  });
}

export async function myReviews(userId: string): Promise<MyReviewDto[]> {
  const rows = await prisma.review.findMany({
    where: { userId },
    include: myInclude,
    orderBy: { createdAt: 'desc' },
  });
  return rows.map(toMyReview);
}

async function ownReview(tx: Tx, userId: string, id: string) {
  const r = await tx.review.findFirst({ where: { id, userId } });
  if (!r) throw notFound('Review');
  return r;
}

/** An edited review goes back to moderation (and leaves the rating until approved again). */
export async function updateMyReview(
  userId: string,
  id: string,
  body: UpdateReviewBody,
): Promise<MyReviewDto> {
  return prisma.$transaction(async (tx) => {
    const before = await ownReview(tx, userId, id);
    const updated = await tx.review.update({
      where: { id },
      data: { ...body, status: 'PENDING' },
      include: myInclude,
    });
    if (before.status === 'APPROVED') await refreshRating(tx, before.productId);
    return toMyReview(updated);
  });
}

export async function deleteMyReview(userId: string, id: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const r = await ownReview(tx, userId, id);
    await tx.review.delete({ where: { id } });
    if (r.status === 'APPROVED') await refreshRating(tx, r.productId);
  });
}

// ─── Admin ───────────────────────────────────────────────────────────────────

const adminInclude = {
  product: { select: productSummarySelect },
  user: { select: { id: true, fullName: true, email: true } },
} as const;

export async function adminListReviews(
  query: AdminReviewsQuery,
): Promise<{ items: AdminReviewDto[]; meta: PageMeta }> {
  const where: Prisma.ReviewWhereInput = {
    status: query.status?.length ? { in: query.status } : undefined,
    rating: query.rating,
    productId: query.productId,
    ...(query.q
      ? {
          OR: [
            { product: { name: { contains: query.q, mode: 'insensitive' } } },
            { user: { fullName: { contains: query.q, mode: 'insensitive' } } },
            { comment: { contains: query.q, mode: 'insensitive' } },
            { title: { contains: query.q, mode: 'insensitive' } },
          ],
        }
      : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.review.findMany({
      where,
      include: adminInclude,
      // Oldest pending first is the natural moderation queue; newest first otherwise.
      orderBy:
        query.status?.length === 1 && query.status[0] === 'PENDING'
          ? { createdAt: 'asc' }
          : { createdAt: 'desc' },
      ...toSkipTake(query),
    }),
    prisma.review.count({ where }),
  ]);
  return { items: rows.map(toAdminReview), meta: buildMeta(query, total) };
}

export async function reviewCounts(): Promise<Record<'PENDING' | 'APPROVED' | 'REJECTED', number>> {
  const groups = await prisma.review.groupBy({ by: ['status'], _count: { _all: true } });
  const counts = { PENDING: 0, APPROVED: 0, REJECTED: 0 };
  for (const g of groups) counts[g.status] = g._count._all;
  return counts;
}

async function adminRow(tx: Db, id: string) {
  const r = await tx.review.findUnique({ where: { id }, include: adminInclude });
  if (!r) throw notFound('Review');
  return r;
}

export async function adminGetReview(id: string): Promise<AdminReviewDto> {
  return toAdminReview(await adminRow(prisma, id));
}

export async function moderateReview(
  id: string,
  body: ModerateReviewBody,
  ctx: RequestContext,
): Promise<AdminReviewDto> {
  return prisma.$transaction(async (tx) => {
    const before = await adminRow(tx, id);
    await tx.review.update({
      where: { id },
      data: { status: body.status, adminReply: body.adminReply },
    });
    if (before.status !== body.status) await refreshRating(tx, before.productId);
    await audit(tx, ctx, {
      action: 'review.moderate',
      entityType: 'Review',
      entityId: id,
      changes: { before: { status: before.status }, after: { status: body.status } },
    });
    return toAdminReview(await adminRow(tx, id));
  });
}

export async function replyToReview(
  id: string,
  body: ReplyReviewBody,
  ctx: RequestContext,
): Promise<AdminReviewDto> {
  return prisma.$transaction(async (tx) => {
    const before = await adminRow(tx, id);
    await tx.review.update({ where: { id }, data: { adminReply: body.adminReply } });
    await audit(tx, ctx, {
      action: 'review.reply',
      entityType: 'Review',
      entityId: id,
      changes: {
        before: { adminReply: before.adminReply },
        after: { adminReply: body.adminReply },
      },
    });
    return toAdminReview(await adminRow(tx, id));
  });
}

export async function adminDeleteReview(id: string, ctx: RequestContext): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const r = await adminRow(tx, id);
    await tx.review.delete({ where: { id } });
    if (r.status === 'APPROVED') await refreshRating(tx, r.productId);
    await audit(tx, ctx, {
      action: 'review.delete',
      entityType: 'Review',
      entityId: id,
      changes: { before: { productId: r.productId, rating: r.rating, userId: r.userId } },
    });
  });
}
