import { z } from 'zod';
import { paginationQuery } from '../../utils/pagination.ts';
import { nullableText, queryList, slugParam } from '../../utils/zod.ts';
import { entityId } from '../categories/categories.schema.ts';

export const reviewStatus = z.enum(['PENDING', 'APPROVED', 'REJECTED']);
const rating = z.number().int().min(1).max(5);
const queryRating = z.coerce.number().int().min(1).max(5);

export const productReviewsParams = slugParam;

export const productReviewsQuery = paginationQuery.extend({
  rating: queryRating.optional(),
  sort: z.enum(['newest', 'highest', 'lowest']).default('newest'),
});

const content = {
  rating,
  title: nullableText(100).optional(),
  comment: nullableText(2000).optional(),
};

export const createReviewBody = z.object({ productId: entityId, ...content }).strict();

export const updateReviewBody = z
  .object(content)
  .partial()
  .strict()
  .refine((b) => Object.values(b).some((v) => v !== undefined), 'Nothing to update');

export const adminReviewsQuery = paginationQuery.extend({
  /** Product name, customer name or review text. */
  q: z.string().trim().min(1).max(100).optional(),
  status: queryList.pipe(z.array(reviewStatus)).optional(),
  rating: queryRating.optional(),
  productId: entityId.optional(),
});

export const moderateReviewBody = z
  .object({
    status: z.enum(['APPROVED', 'REJECTED']),
    /** Public reply shown under the review; null removes it. */
    adminReply: nullableText(1000).optional(),
  })
  .strict();

export const replyReviewBody = z.object({ adminReply: nullableText(1000) }).strict();

export type ProductReviewsQuery = z.infer<typeof productReviewsQuery>;
export type CreateReviewBody = z.infer<typeof createReviewBody>;
export type UpdateReviewBody = z.infer<typeof updateReviewBody>;
export type AdminReviewsQuery = z.infer<typeof adminReviewsQuery>;
export type ModerateReviewBody = z.infer<typeof moderateReviewBody>;
export type ReplyReviewBody = z.infer<typeof replyReviewBody>;
