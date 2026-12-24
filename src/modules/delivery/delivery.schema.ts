import { z } from 'zod';
import { paginationQuery } from '../../utils/pagination.ts';
import { isoDateTime, moneyField, nullableText, queryBoolean, queryList } from '../../utils/zod.ts';
import { phone } from '../auth/auth.schema.ts';
import { entityId } from '../categories/categories.schema.ts';
import { deliveryMethod } from '../orders/orders.schema.ts';

// ─── Zones ───────────────────────────────────────────────────────────────────

const town = z.string().trim().min(2).max(80);

/** Towns or estates the zone covers; duplicates (any case) are dropped. Empty = the whole county. */
const towns = z
  .array(town)
  .max(100)
  .transform((list) => {
    const seen = new Set<string>();
    return list.filter((t) => {
      const key = t.toLowerCase().replace(/\s+/g, ' ');
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  });

const days = z.number().int().min(0).max(30);

const zoneFields = {
  name: z.string().trim().min(2).max(80),
  county: z.string().trim().min(2).max(80),
  towns,
  description: nullableText(300).optional(),
  fee: moneyField,
  /** Free delivery from this order total (after discounts); overrides the store-wide threshold. */
  freeDeliveryThreshold: moneyField.nullable().optional(),
  estimatedDaysMin: days.optional(),
  estimatedDaysMax: days.optional(),
  isActive: z.boolean().optional(),
};

const daysInOrder = (z: { estimatedDaysMin?: number; estimatedDaysMax?: number }) =>
  z.estimatedDaysMin === undefined ||
  z.estimatedDaysMax === undefined ||
  z.estimatedDaysMin <= z.estimatedDaysMax;
const daysIssue = { message: 'Must be at least the minimum', path: ['estimatedDaysMax'] };

export const createZoneBody = z
  .object({ ...zoneFields, towns: towns.default([]) })
  .strict()
  .refine(daysInOrder, daysIssue);

export const updateZoneBody = z
  .object(zoneFields)
  .partial()
  .strict()
  .refine((b) => Object.values(b).some((v) => v !== undefined), 'Nothing to update')
  .refine(daysInOrder, daysIssue);

export const reorderZonesBody = z.object({ ids: z.array(entityId).min(1).max(200) }).strict();

export const matchZoneQuery = z.object({
  county: z.string().trim().min(2).max(80),
  town: z.string().trim().min(2).max(80),
});

export type CreateZoneBody = z.infer<typeof createZoneBody>;
export type UpdateZoneBody = z.infer<typeof updateZoneBody>;
export type ReorderZonesBody = z.infer<typeof reorderZonesBody>;
export type MatchZoneQuery = z.infer<typeof matchZoneQuery>;

// ─── Deliveries ──────────────────────────────────────────────────────────────

export const deliveryStatus = z.enum([
  'PENDING',
  'SCHEDULED',
  'DISPATCHED',
  'IN_TRANSIT',
  'DELIVERED',
  'FAILED',
  'RETURNED',
]);

export const deliveriesQuery = paginationQuery.extend({
  /** Order number, customer name or phone, rider name or tracking reference. */
  q: z.string().trim().min(1).max(100).optional(),
  status: queryList.pipe(z.array(deliveryStatus)).optional(),
  zoneId: entityId.optional(),
  method: deliveryMethod.optional(),
  /**
   * Still to do: not delivered or returned and the order still live; or, for a cancelled or refunded order, goods
   * still out (sent out, on the way or failed) that must be returned to the shop.
   */
  open: queryBoolean.optional(),
  /** Estimated for this Nairobi day (YYYY-MM-DD): the day's run sheet. */
  date: z.iso.date().optional(),
  sort: z.enum(['newest', 'oldest', 'estimated']).default('newest'),
});

/** Assignment details. Send null to clear a field. */
export const updateDeliveryBody = z
  .object({
    courierName: nullableText(80).optional(),
    riderName: nullableText(80).optional(),
    riderPhone: phone.nullable().optional(),
    trackingReference: nullableText(80).optional(),
    estimatedDeliveryDate: isoDateTime.nullable().optional(),
    /** Internal: never shown to the customer. */
    notes: nullableText(1000).optional(),
  })
  .strict()
  .refine((b) => Object.values(b).some((v) => v !== undefined), 'Nothing to update');

export const deliveryStatusBody = z
  .object({
    status: deliveryStatus,
    /** Shown to the customer (order timeline or the failed-delivery message). */
    note: nullableText(500).optional(),
  })
  .strict();

export type DeliveriesQuery = z.infer<typeof deliveriesQuery>;
export type UpdateDeliveryBody = z.infer<typeof updateDeliveryBody>;
export type DeliveryStatusBody = z.infer<typeof deliveryStatusBody>;
