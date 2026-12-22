import { createApiRouter, type ApiRouter } from '../../lib/api-router.ts';
import { optionalShopper } from '../../middleware/auth.ts';
import type { Limiters } from '../../middleware/rate-limit.ts';
import * as controller from './cart.controller.ts';
import { addItemBody, applyCouponBody, itemParams, setQuantityBody } from './cart.schema.ts';

const WHO =
  'Guests send the `x-cart-token` from the last cart response (the first change creates the cart and returns one). Signed-in shoppers send their Bearer token; if they also send a guest token, that cart is merged into theirs and `cartToken` comes back null.';

/** /api/v1/cart: one cart per shopper or guest. Every call returns the whole cart with live prices. */
export function cartRoutes(limiters: Limiters): ApiRouter {
  const r = createApiRouter({ path: '/cart', tag: 'Cart', secured: false });
  const guard = optionalShopper;

  r.get('/', { summary: 'The current cart', description: WHO, guard }, controller.get);
  r.post(
    '/items',
    {
      summary: 'Add a product (adds to the quantity already in the cart)',
      description: `${WHO} 409 when the stock is not enough.`,
      body: addItemBody,
      guard,
    },
    controller.addItem,
  );
  r.patch(
    '/items/:productId',
    {
      summary: 'Set the quantity of a line',
      description: 'Lowering is always allowed; raising is checked against stock.',
      params: itemParams,
      body: setQuantityBody,
      guard,
    },
    controller.setQuantity,
  );
  r.delete(
    '/items/:productId',
    { summary: 'Remove a line', params: itemParams, guard },
    controller.removeItem,
  );
  r.delete('/', { summary: 'Empty the cart and remove its coupon', guard }, controller.clear);
  r.post(
    '/coupon',
    {
      summary: 'Apply a coupon code',
      description:
        'Refused (400, with the reason) when it does not apply to this cart now. Rate limited.',
      body: applyCouponBody,
      guard,
      limit: limiters.coupon,
    },
    controller.applyCoupon,
  );
  r.delete('/coupon', { summary: 'Remove the coupon', guard }, controller.removeCoupon);
  return r;
}
