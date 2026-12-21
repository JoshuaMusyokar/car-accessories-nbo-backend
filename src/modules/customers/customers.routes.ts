import { ROLES } from '../../config/roles.ts';
import { createApiRouter, type ApiRouter } from '../../lib/api-router.ts';
import { requireStaff } from '../../middleware/auth.ts';
import { idParam } from '../../utils/zod.ts';
import * as controller from './customers.controller.ts';
import { customerStatusBody, listCustomersQuery } from './customers.schema.ts';

/**
 * /api/v1/admin/customers. Order staff can look customers up (to help with an
 * order); only Super Admin and Admin can suspend or disable an account.
 */
export function adminCustomersRoutes(): ApiRouter {
  const r = createApiRouter({ path: '/admin/customers', tag: 'Admin: Customers' });
  const read = requireStaff(ROLES.orders);
  r.get(
    '/',
    {
      summary: 'List customers with order counts and paid totals',
      query: listCustomersQuery,
      guard: read,
    },
    controller.list,
  );
  r.get(
    '/:id',
    {
      summary: 'A customer: addresses, recent orders and totals',
      params: idParam,
      guard: read,
    },
    controller.get,
  );
  r.patch(
    '/:id/status',
    {
      summary: 'Suspend, disable or reactivate a customer account',
      description: 'Anything but ACTIVE signs the customer out on every device.',
      params: idParam,
      body: customerStatusBody,
      guard: requireStaff(ROLES.management),
    },
    controller.setStatus,
  );
  return r;
}
