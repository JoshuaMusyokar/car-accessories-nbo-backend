import { createApiRouter, type ApiRouter } from '../../lib/api-router.ts';
import { optionalShopper } from '../../middleware/auth.ts';
import type { Limiters } from '../../middleware/rate-limit.ts';
import * as controller from './checkout.controller.ts';
import { placeOrderBody, quoteBody } from './checkout.schema.ts';

const WHO =
  'Uses the same cart as /cart: guests send `x-cart-token`, signed-in shoppers their Bearer token.';

/** /api/v1/checkout. No online payment: the order is placed unpaid and the shop collects payment. */
export function checkoutRoutes(limiters: Limiters): ApiRouter {
  const r = createApiRouter({ path: '/checkout', tag: 'Checkout', secured: false });
  const guard = optionalShopper;

  r.get(
    '/options',
    {
      summary: 'Delivery zones, pickup, guest checkout and payment instructions',
      description: 'Everything the checkout screen needs up front, in one request.',
    },
    controller.options,
  );
  r.post(
    '/quote',
    {
      summary: 'Preview the order total',
      description: `${WHO} Re-checks prices, stock and the coupon and adds the delivery fee for the chosen zone (or the saved address's zone). \`problems\` lists what blocks the order.`,
      body: quoteBody,
      guard,
    },
    controller.quote,
  );
  r.post(
    '/',
    {
      summary: 'Place the order',
      description: `${WHO} Requires an \`Idempotency-Key\` header (one per order attempt): a retry with the same key returns the same order (200) instead of a second one. Guests send \`contact\`. 409 when stock, prices or the coupon changed (with details), or when \`expectedTotal\` no longer matches. The cart is emptied; the order starts PENDING and UNPAID. Rate limited.`,
      body: placeOrderBody,
      status: 201,
      guard,
      limit: limiters.checkout,
    },
    controller.place,
  );
  return r;
}
