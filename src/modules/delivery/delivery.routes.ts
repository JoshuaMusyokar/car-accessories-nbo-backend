import { ROLES } from '../../config/roles.ts';
import { createApiRouter, type ApiRouter } from '../../lib/api-router.ts';
import { requireStaff } from '../../middleware/auth.ts';
import { publicCache } from '../../middleware/cache.ts';
import { idParam } from '../../utils/zod.ts';
import * as controller from './delivery.controller.ts';
import {
  createZoneBody,
  deliveriesQuery,
  deliveryStatusBody,
  matchZoneQuery,
  reorderZonesBody,
  updateDeliveryBody,
  updateZoneBody,
} from './delivery.schema.ts';

/** /api/v1/delivery: public zone list and lookup (cacheable). */
export function deliveryRoutes(): ApiRouter {
  const r = createApiRouter({ path: '/delivery', tag: 'Delivery' });
  r.router.use(publicCache);
  r.get('/zones', { summary: 'Active delivery zones with fees and days' }, controller.publicZones);
  r.get(
    '/zones/match',
    {
      summary: 'The zone (fee, days) for a county and town',
      description:
        '`zone` is null when no zone covers the place (the shop may still deliver on request).',
      query: matchZoneQuery,
    },
    controller.matchZone,
  );
  return r;
}

/** /api/v1/admin/delivery/zones. Super Admin and Admin change zones; all staff can read them. */
export function adminZonesRoutes(): ApiRouter {
  const r = createApiRouter({ path: '/admin/delivery/zones', tag: 'Admin: Delivery' });
  const read = requireStaff(ROLES.staff);
  const write = requireStaff(ROLES.management);

  r.get('/', { summary: 'All zones, including inactive ones', guard: read }, controller.listZones);
  r.patch(
    '/reorder',
    {
      summary: 'Order zones as shown at checkout (send every id)',
      body: reorderZonesBody,
      guard: write,
    },
    controller.reorderZones,
  );
  r.get('/:id', { summary: 'A zone', params: idParam, guard: read }, controller.getZone);
  r.post(
    '/',
    {
      summary: 'Create a zone',
      description:
        'List the towns or estates it covers, or none for a whole county. Two active zones in one county cannot share a town (409).',
      body: createZoneBody,
      status: 201,
      guard: write,
    },
    controller.createZone,
  );
  r.patch(
    '/:id',
    {
      summary: 'Update a zone (fee changes apply to new orders only)',
      params: idParam,
      body: updateZoneBody,
      guard: write,
    },
    controller.updateZone,
  );
  r.delete(
    '/:id',
    {
      summary: 'Delete a zone no order has used',
      description: 'Zones with orders are refused (409): deactivate them instead.',
      params: idParam,
      status: 204,
      guard: write,
    },
    controller.deleteZone,
  );
  return r;
}

/** /api/v1/admin/deliveries: the dispatch board. All staff read; order staff change. */
export function adminDeliveriesRoutes(): ApiRouter {
  const r = createApiRouter({ path: '/admin/deliveries', tag: 'Admin: Delivery' });
  const read = requireStaff(ROLES.staff);
  const write = requireStaff(ROLES.orders);

  r.get(
    '/',
    {
      summary: 'List deliveries',
      description:
        "`open=true` for work still to do (including goods out on a cancelled order, which must come back), `date` for a day's run sheet (by estimated date), `sort=estimated` for the soonest first. Each row says what the rider collects.",
      query: deliveriesQuery,
      guard: read,
    },
    controller.listDeliveries,
  );
  r.get('/:id', { summary: 'A delivery', params: idParam, guard: read }, controller.getDelivery);
  r.patch(
    '/:id',
    {
      summary: 'Assign the rider or courier, tracking reference and date',
      description:
        'The customer sees the rider while the order is on its way; `notes` stay internal.',
      params: idParam,
      body: updateDeliveryBody,
      guard: write,
    },
    controller.updateDelivery,
  );
  r.patch(
    '/:id/status',
    {
      summary: 'Move a delivery on (keeps the order in step)',
      description:
        'PENDING → SCHEDULED → DISPATCHED → IN_TRANSIT → DELIVERED; FAILED can be retried or RETURNED. Dispatching ships the order (it must be READY_FOR_DISPATCH); DELIVERED completes it; FAILED tells the customer. Pickup orders go PENDING → DELIVERED when collected. For a cancelled order only RETURNED is possible.',
      params: idParam,
      body: deliveryStatusBody,
      guard: write,
    },
    controller.updateStatus,
  );
  return r;
}
