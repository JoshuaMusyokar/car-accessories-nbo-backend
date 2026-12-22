import { ROLES } from '../../config/roles.ts';
import { createApiRouter, type ApiRouter } from '../../lib/api-router.ts';
import { requireStaff } from '../../middleware/auth.ts';
import * as controller from './reports.controller.ts';
import {
  bestSellersQuery,
  customersReportQuery,
  monthlyQuery,
  salesQuery,
} from './reports.schema.ts';

const RANGE_NOTE =
  'Days are Nairobi calendar days. Default range: the last 30 days; at most 366 days. Sales count orders that are not cancelled or refunded, by the day they were placed; revenue counts orders marked paid, by the day they were paid.';

/**
 * /api/v1/reports. Order staff see sales, inventory staff see stock, and
 * management sees everything; best sellers are open to all staff.
 */
export function reportsRoutes(): ApiRouter {
  const r = createApiRouter({ path: '/reports', tag: 'Reports' });
  r.get(
    '/dashboard',
    {
      summary: 'Admin home screen numbers, tailored to the role',
      description:
        'Sections the role does not cover are null: sales, salesChart and recentOrders need order access; stock needs catalogue access; customers needs Admin.',
      guard: requireStaff(),
    },
    controller.dashboard,
  );
  r.get(
    '/sales',
    {
      summary: 'Sales and revenue by day, week or month',
      description: RANGE_NOTE,
      query: salesQuery,
      guard: requireStaff(ROLES.orders),
    },
    controller.sales,
  );
  r.get(
    '/best-sellers',
    {
      summary: 'Best-selling products and categories',
      description: RANGE_NOTE,
      query: bestSellersQuery,
      guard: requireStaff(),
    },
    controller.bestSellers,
  );
  r.get(
    '/monthly',
    {
      summary: 'Month-by-month statistics for a year',
      query: monthlyQuery,
      guard: requireStaff(ROLES.management),
    },
    controller.monthly,
  );
  r.get(
    '/stock',
    {
      summary: 'Stock levels and stock value, overall and by category',
      description: 'The low-stock product list is GET /admin/products/low-stock.',
      guard: requireStaff(ROLES.catalog),
    },
    controller.stock,
  );
  r.get(
    '/customers',
    {
      summary: 'New customers, repeat buyers and top spenders',
      description: RANGE_NOTE,
      query: customersReportQuery,
      guard: requireStaff(ROLES.management),
    },
    controller.customers,
  );
  return r;
}
