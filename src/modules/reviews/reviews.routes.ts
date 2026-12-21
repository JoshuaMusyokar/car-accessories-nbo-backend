import { ROLES } from '../../config/roles.ts';
import { createApiRouter, type ApiRouter } from '../../lib/api-router.ts';
import { requireShopper, requireStaff } from '../../middleware/auth.ts';
import type { Limiters } from '../../middleware/rate-limit.ts';
import { publicCache } from '../../middleware/cache.ts';
import { idParam } from '../../utils/zod.ts';
import * as controller from './reviews.controller.ts';
import {
  adminReviewsQuery,
  createReviewBody,
  moderateReviewBody,
  productReviewsParams,
  productReviewsQuery,
  replyReviewBody,
  updateReviewBody,
} from './reviews.schema.ts';

/** /api/v1/products/:slug/reviews: approved reviews of a product (cacheable). */
export function productReviewsRoutes(): ApiRouter {
  const r = createApiRouter({ path: '/products/:slug/reviews', tag: 'Reviews' });
  r.router.use(publicCache);
  r.get(
    '/',
    {
      summary: "A product's approved reviews with a rating summary",
      description: 'Authors appear as first name and initial ("Wanjiru K.").',
      params: productReviewsParams,
      query: productReviewsQuery,
    },
    controller.forProduct,
  );
  return r;
}

/** /api/v1/reviews: a signed-in customer's own reviews. */
export function reviewsRoutes(limiters: Limiters): ApiRouter {
  const r = createApiRouter({ path: '/reviews', tag: 'Reviews', secured: true });
  const guard = requireShopper;
  r.post(
    '/',
    {
      summary: 'Review a product',
      description:
        'One review per product (409 after that: edit it instead). Reviews are published after moderation; a delivered order with the product marks it a verified purchase.',
      body: createReviewBody,
      status: 201,
      limit: limiters.reviews,
      guard,
    },
    controller.create,
  );
  r.get('/mine', { summary: 'My reviews with their status', guard }, controller.mine);
  r.patch(
    '/:id',
    {
      summary: 'Edit my review (it goes back to moderation)',
      params: idParam,
      body: updateReviewBody,
      limit: limiters.reviews,
      guard,
    },
    controller.updateMine,
  );
  r.delete(
    '/:id',
    { summary: 'Delete my review', params: idParam, status: 204, guard },
    controller.deleteMine,
  );
  return r;
}

/** /api/v1/admin/reviews: moderation. Super Admin, Admin and Inventory Manager. */
export function adminReviewsRoutes(): ApiRouter {
  const r = createApiRouter({ path: '/admin/reviews', tag: 'Admin: Reviews' });
  const guard = requireStaff(ROLES.catalog);
  r.get(
    '/',
    {
      summary: 'List reviews',
      description: 'Filter `status=PENDING` for the moderation queue (oldest first).',
      query: adminReviewsQuery,
      guard,
    },
    controller.adminList,
  );
  r.get('/counts', { summary: 'Review counts per status', guard }, controller.adminCounts);
  r.get('/:id', { summary: 'A review', params: idParam, guard }, controller.adminGet);
  r.patch(
    '/:id/moderate',
    {
      summary: 'Approve or reject a review (optionally with a public reply)',
      description: "The product's rating is recalculated from approved reviews.",
      params: idParam,
      body: moderateReviewBody,
      guard,
    },
    controller.moderate,
  );
  r.patch(
    '/:id/reply',
    { summary: 'Set or remove the public reply', params: idParam, body: replyReviewBody, guard },
    controller.reply,
  );
  r.delete(
    '/:id',
    { summary: 'Delete a review', params: idParam, status: 204, guard },
    controller.adminDelete,
  );
  return r;
}
