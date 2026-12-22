import { createApiRouter, type ApiRouter } from '../../lib/api-router.ts';
import { requireShopper } from '../../middleware/auth.ts';
import * as controller from './wishlist.controller.ts';
import { mergeWishlistBody, productParam } from './wishlist.schema.ts';

/** /api/v1/wishlist: the signed-in shopper's saved products. Writes return the saved product ids. */
export function wishlistRoutes(): ApiRouter {
  const r = createApiRouter({ path: '/wishlist', tag: 'Wishlist', secured: true });
  const guard = requireShopper;

  r.get('/', { summary: 'Saved products (cards), newest first', guard }, controller.list);
  r.get('/ids', { summary: 'Saved product ids (for heart icons)', guard }, controller.ids);
  r.post(
    '/merge',
    {
      summary: 'Add products saved while signed out',
      description: 'Unknown or hidden products are skipped. Returns the saved ids.',
      body: mergeWishlistBody,
      guard,
    },
    controller.merge,
  );
  r.put(
    '/:productId',
    { summary: 'Save a product (idempotent)', params: productParam, guard },
    controller.add,
  );
  r.delete(
    '/:productId',
    { summary: 'Remove a saved product', params: productParam, guard },
    controller.remove,
  );
  return r;
}
