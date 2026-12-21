import type { Prisma, Review } from '../../generated/prisma/client.ts';
import type { ReviewStatus } from '../../generated/prisma/enums.ts';
import { imageSet, type StoredImage } from '../../lib/storage.ts';

/** "Wanjiru K." — shoppers' full names and emails are never published. */
export function displayName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/);
  const first = parts[0] ?? 'Customer';
  const last = parts.length > 1 ? parts.at(-1)!.charAt(0).toUpperCase() : '';
  return last ? `${first} ${last}.` : first;
}

export interface PublicReviewDto {
  id: string;
  rating: number;
  title: string | null;
  comment: string | null;
  authorName: string;
  isVerifiedPurchase: boolean;
  adminReply: string | null;
  createdAt: string;
}

export function toPublicReview(r: Review & { user: { fullName: string } }): PublicReviewDto {
  return {
    id: r.id,
    rating: r.rating,
    title: r.title,
    comment: r.comment,
    authorName: displayName(r.user.fullName),
    isVerifiedPurchase: r.isVerifiedPurchase,
    adminReply: r.adminReply,
    createdAt: r.createdAt.toISOString(),
  };
}

export const productSummarySelect = {
  id: true,
  name: true,
  slug: true,
  images: {
    orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }],
    take: 1,
    select: { url: true },
  },
} satisfies Prisma.ProductSelect;

type ProductSummaryRow = Prisma.ProductGetPayload<{ select: typeof productSummarySelect }>;

export interface ReviewProductDto {
  id: string;
  name: string;
  slug: string;
  image: StoredImage | null;
}

const productDto = (p: ProductSummaryRow): ReviewProductDto => ({
  id: p.id,
  name: p.name,
  slug: p.slug,
  image: imageSet(p.images[0]?.url),
});

/** A customer's own review, with its moderation status. */
export interface MyReviewDto extends Omit<PublicReviewDto, 'authorName'> {
  status: ReviewStatus;
  product: ReviewProductDto;
  updatedAt: string;
}

export function toMyReview(r: Review & { product: ProductSummaryRow }): MyReviewDto {
  return {
    id: r.id,
    rating: r.rating,
    title: r.title,
    comment: r.comment,
    isVerifiedPurchase: r.isVerifiedPurchase,
    adminReply: r.adminReply,
    createdAt: r.createdAt.toISOString(),
    status: r.status,
    product: productDto(r.product),
    updatedAt: r.updatedAt.toISOString(),
  };
}

export interface AdminReviewDto extends MyReviewDto {
  customer: { id: string; fullName: string; email: string };
  orderId: string | null;
}

export function toAdminReview(
  r: Review & { product: ProductSummaryRow; user: { id: string; fullName: string; email: string } },
): AdminReviewDto {
  return { ...toMyReview(r), customer: r.user, orderId: r.orderId };
}
