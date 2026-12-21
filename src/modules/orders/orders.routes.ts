import { ROLES } from '../../config/roles.ts';
import { createApiRouter, type ApiRouter } from '../../lib/api-router.ts';
import { requireShopper, requireStaff } from '../../middleware/auth.ts';
import type { Limiters } from '../../middleware/rate-limit.ts';
import { idParam } from '../../utils/zod.ts';
import * as controller from './orders.controller.ts';
import {
  adminOrdersQuery,
  cancelOrderBody,
  myOrdersQuery,
  orderNumberParam,
  trackOrderQuery,
  updateNotesBody,
  updatePaymentBody,
  updateStatusBody,
} from './orders.schema.ts';

/** /api/v1/orders: a customer's own orders, and order tracking for guests. */
export function ordersRoutes(limiters: Limiters): ApiRouter {
  const r = createApiRouter({ path: '/orders', tag: 'Orders', secured: false });
  const guard = requireShopper;

  r.get(
    '/track',
    {
      summary: 'Track an order with its number and phone number',
      description:
        'For guests (and anyone signed out). `phone` must match the phone on the order; a wrong pair is a 404. Rate limited.',
      query: trackOrderQuery,
      limit: limiters.orderTrack,
    },
    controller.track,
  );
  r.get(
    '/',
    { summary: 'My orders, newest first', query: myOrdersQuery, guard, secured: true },
    controller.listMine,
  );
  r.get(
    '/:orderNumber',
    { summary: 'One of my orders', params: orderNumberParam, guard, secured: true },
    controller.getMine,
  );
  r.post(
    '/:orderNumber/cancel',
    {
      summary: 'Cancel my order',
      description:
        'Allowed while the order is unpaid and in a status the store allows (by default PENDING or CONFIRMED); 409 otherwise. Stock goes back and a coupon use is released.',
      params: orderNumberParam,
      body: cancelOrderBody,
      guard,
      secured: true,
    },
    controller.cancelMine,
  );
  return r;
}

/** /api/v1/admin/orders. Every staff member can read; order staff can change. */
export function adminOrdersRoutes(): ApiRouter {
  const r = createApiRouter({ path: '/admin/orders', tag: 'Admin: Orders' });
  const read = requireStaff(ROLES.staff);
  const write = requireStaff(ROLES.orders);

  r.get(
    '/',
    {
      summary: 'List orders',
      description:
        '`q` matches order number, customer name, email or phone (any format). `status` takes several values (comma-separated). Days are Nairobi days.',
      query: adminOrdersQuery,
      guard: read,
    },
    controller.adminList,
  );
  r.get(
    '/counts',
    { summary: 'Order counts per status (for tabs)', guard: read },
    controller.adminCounts,
  );
  r.get(
    '/:id',
    {
      summary: 'An order with its timeline',
      description: '`nextStatuses` lists the statuses it may move to.',
      params: idParam,
      guard: read,
    },
    controller.adminGet,
  );
  r.patch(
    '/:id/status',
    {
      summary: 'Move an order to its next status',
      description:
        'PENDING → CONFIRMED → PROCESSING → READY_FOR_DISPATCH → SHIPPED → DELIVERED (pickup orders go from READY_FOR_DISPATCH to DELIVERED), CANCELLED any time before delivery, REFUNDED (paid orders only) after delivery. Cancelling returns stock and the coupon use; refunding returns stock. The customer gets an email; `note` is shown to them.',
      params: idParam,
      body: updateStatusBody,
      guard: write,
    },
    controller.updateStatus,
  );
  r.patch(
    '/:id/payment',
    {
      summary: 'Record a payment (no online payments: staff mark orders paid)',
      description:
        'UNPAID → PAID when the money is received (optional `reference`, e.g. the M-Pesa code). PAID → UNPAID to correct a mistake. PAID → REFUNDED for a cancelled order.',
      params: idParam,
      body: updatePaymentBody,
      guard: write,
    },
    controller.updatePayment,
  );
  r.patch(
    '/:id/notes',
    {
      summary: 'Internal notes (never shown to the customer)',
      params: idParam,
      body: updateNotesBody,
      guard: write,
    },
    controller.updateNotes,
  );
  return r;
}
