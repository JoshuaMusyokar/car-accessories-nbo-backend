import { ROLES } from '../../config/roles.ts';
import { createApiRouter, type ApiRouter } from '../../lib/api-router.ts';
import { requireStaff } from '../../middleware/auth.ts';
import { idParam } from '../../utils/zod.ts';
import * as controller from './coupons.controller.ts';
import { createCouponBody, listCouponsQuery, updateCouponBody } from './coupons.schema.ts';

/** /api/v1/admin/coupons. Super Admin and Admin. */
export function couponsRoutes(): ApiRouter {
  const r = createApiRouter({ path: '/admin/coupons', tag: 'Admin: Coupons' });
  const guard = requireStaff(ROLES.management);

  r.get('/', { summary: 'List coupons', query: listCouponsQuery, guard }, controller.list);
  r.get('/:id', { summary: 'A coupon with its usage', params: idParam, guard }, controller.get);
  r.post(
    '/',
    {
      summary: 'Create a coupon',
      description:
        'PERCENTAGE (value 1–100, optional maxDiscount cap), FIXED_AMOUNT (value in KES) or FREE_DELIVERY. Codes are stored upper-case.',
      body: createCouponBody,
      status: 201,
      guard,
    },
    controller.create,
  );
  r.patch(
    '/:id',
    {
      summary: 'Update a coupon',
      description: 'The code of a coupon that has been used cannot change.',
      params: idParam,
      body: updateCouponBody,
      guard,
    },
    controller.update,
  );
  r.delete(
    '/:id',
    {
      summary: 'Delete a never-used coupon',
      description: 'Used coupons are refused (409): deactivate them instead.',
      params: idParam,
      status: 204,
      guard,
    },
    controller.remove,
  );
  return r;
}
