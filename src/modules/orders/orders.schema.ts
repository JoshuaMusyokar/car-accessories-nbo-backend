import { z } from 'zod';
import { ORDER_NUMBER_PREFIX } from '../../config/constants.ts';
import { paginationQuery } from '../../utils/pagination.ts';
import { nullableText, queryBoolean, queryList } from '../../utils/zod.ts';
import { phone } from '../auth/auth.schema.ts';

export const orderStatus = z.enum([
  'PENDING',
  'CONFIRMED',
  'PROCESSING',
  'READY_FOR_DISPATCH',
  'SHIPPED',
  'DELIVERED',
  'CANCELLED',
  'REFUNDED',
]);
export const paymentStatus = z.enum(['UNPAID', 'PAID', 'REFUNDED']);
export const deliveryMethod = z.enum(['DELIVERY', 'PICKUP']);

const orderNumberPattern = new RegExp(`^${ORDER_NUMBER_PREFIX}-\\d{4}-\\d{5,}$`);
/** e.g. CAN-2612-00042 (case and spaces forgiven, as typed on a phone). */
export const orderNumber = z
  .string()
  .trim()
  .toUpperCase()
  .regex(orderNumberPattern, 'Enter the order number, e.g. CAN-2612-00042');

export const orderNumberParam = z.object({ orderNumber });

export const myOrdersQuery = paginationQuery.extend({ status: orderStatus.optional() });

export const cancelOrderBody = z.object({ reason: nullableText(300).optional() }).strict();

export const trackOrderQuery = z.object({ number: orderNumber, phone });

/** A calendar day (YYYY-MM-DD) in Nairobi time. */
const day = z.iso.date();

/** Start of a Nairobi calendar day. */
export const nairobiDayStart = (d: string) => new Date(`${d}T00:00:00+03:00`);

export const adminOrdersQuery = paginationQuery.extend({
  /** Order number, customer name, phone or email. */
  q: z.string().trim().min(1).max(100).optional(),
  status: queryList.pipe(z.array(orderStatus)).optional(),
  paymentStatus: paymentStatus.optional(),
  deliveryMethod: deliveryMethod.optional(),
  /** Guest orders only (true) or account orders only (false). */
  guest: queryBoolean.optional(),
  /** Placed on or after this day. */
  from: day.optional(),
  /** Placed on or before this day. */
  to: day.optional(),
  sort: z.enum(['newest', 'oldest', 'total_desc', 'total_asc']).default('newest'),
});

export const updateStatusBody = z
  .object({
    status: orderStatus,
    /** Shown to the customer in the order timeline and the status email. */
    note: nullableText(500).optional(),
  })
  .strict();

export const updatePaymentBody = z
  .object({
    paymentStatus,
    /** e.g. the M-Pesa confirmation code the shop received. */
    reference: nullableText(100).optional(),
  })
  .strict();

export const updateNotesBody = z.object({ adminNotes: nullableText(2000) }).strict();

export type MyOrdersQuery = z.infer<typeof myOrdersQuery>;
export type CancelOrderBody = z.infer<typeof cancelOrderBody>;
export type TrackOrderQuery = z.infer<typeof trackOrderQuery>;
export type AdminOrdersQuery = z.infer<typeof adminOrdersQuery>;
export type UpdateStatusBody = z.infer<typeof updateStatusBody>;
export type UpdatePaymentBody = z.infer<typeof updatePaymentBody>;
export type UpdateNotesBody = z.infer<typeof updateNotesBody>;
