import { ROLES } from '../../config/roles.ts';
import { createApiRouter, type ApiRouter } from '../../lib/api-router.ts';
import { requireStaff } from '../../middleware/auth.ts';
import * as controller from './inventory.controller.ts';
import { adjustStockBody, transactionsQuery } from './inventory.schema.ts';

/** /api/v1/admin/inventory: stock changes and the stock ledger. Catalogue roles only. */
export function inventoryRoutes(): ApiRouter {
  const r = createApiRouter({ path: '/admin/inventory', tag: 'Admin: Inventory' });
  const guard = requireStaff(ROLES.catalog);

  r.post(
    '/adjustments',
    {
      summary: 'Record deliveries, returns, damage or a stock take',
      description:
        'Up to 100 products in one go, all or nothing. RESTOCK/RETURN add `quantity`, DAMAGE removes it, ADJUSTMENT sets `newQuantity`. Stock never goes below zero (409). Crossing the low-stock level notifies the stock team. The low-stock list is GET /admin/products/low-stock.',
      body: adjustStockBody,
      guard,
    },
    controller.adjust,
  );
  r.get(
    '/transactions',
    { summary: 'The stock ledger, newest first', query: transactionsQuery, guard },
    controller.transactions,
  );
  return r;
}
