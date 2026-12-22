import type { Order, Prisma } from '../../generated/prisma/client.ts';
import { audit, diff, type RequestContext } from '../../lib/audit.ts';
import { logger } from '../../lib/logger.ts';
import { sendMailSafely } from '../../lib/mailer.ts';
import { prisma, type Db } from '../../lib/prisma.ts';
import { conflict, notFound } from '../../utils/api-error.ts';
import { nairobiDayRange } from '../../utils/dates.ts';
import { buildMeta, toSkipTake, type PageMeta } from '../../utils/pagination.ts';
import { loadStoreRules, type StoreRules } from '../settings/settings.store.ts';
import { orderStatusEmail } from './orders.emails.ts';
import { applyStatusChange, lockOrder, nextStatuses } from './orders.lifecycle.ts';
import {
  orderInclude,
  orderListInclude,
  toAdminOrderDto,
  toAdminOrderRow,
  toOrderDto,
  toOrderSummary,
  type AdminOrderDto,
  type AdminOrderRowDto,
  type OrderDto,
  type OrderRow,
  type OrderSummaryDto,
} from './orders.mapper.ts';
import {
  type AdminOrdersQuery,
  type CancelOrderBody,
  type MyOrdersQuery,
  type TrackOrderQuery,
  type UpdateNotesBody,
  type UpdatePaymentBody,
  type UpdateStatusBody,
} from './orders.schema.ts';

/** A customer may cancel from their account while the order is early enough and unpaid. */
export function customerCanCancel(o: Pick<Order, 'status' | 'paymentStatus'>, rules: StoreRules) {
  return o.paymentStatus === 'UNPAID' && rules.customerCancellableStatuses.includes(o.status);
}

export function customerView(o: OrderRow, rules: StoreRules, isGuestView = false): OrderDto {
  return toOrderDto(o, {
    // Guests cannot cancel online; they contact the shop.
    canCancel: !isGuestView && o.userId !== null && customerCanCancel(o, rules),
    paymentInstructions: rules.paymentInstructions,
  });
}

export async function loadOrder(db: Db, where: Prisma.OrderWhereUniqueInput): Promise<OrderRow> {
  const o = await db.order.findUnique({ where, include: orderInclude });
  if (!o) throw notFound('Order');
  return o;
}

/** Emails the customer about a status change, after the change has committed. */
export function emailStatus(o: OrderRow, rules: StoreRules): void {
  const email = orderStatusEmail(customerView(o, rules), o.userId === null);
  if (email) sendMailSafely(email);
}

// ─── Customer ────────────────────────────────────────────────────────────────

export async function listMyOrders(
  userId: string,
  query: MyOrdersQuery,
): Promise<{ items: OrderSummaryDto[]; meta: PageMeta }> {
  const where: Prisma.OrderWhereInput = { userId, status: query.status };
  const [rows, total] = await Promise.all([
    prisma.order.findMany({
      where,
      include: orderListInclude,
      orderBy: { placedAt: 'desc' },
      ...toSkipTake(query),
    }),
    prisma.order.count({ where }),
  ]);
  return { items: rows.map(toOrderSummary), meta: buildMeta(query, total) };
}

/** The customer's own order by number; anyone else's is a 404. */
export async function getMyOrder(userId: string, orderNumber: string): Promise<OrderDto> {
  const [o, rules] = await Promise.all([
    prisma.order.findFirst({ where: { orderNumber, userId }, include: orderInclude }),
    loadStoreRules(),
  ]);
  if (!o) throw notFound('Order');
  return customerView(o, rules);
}

export async function cancelMyOrder(
  userId: string,
  orderNumber: string,
  body: CancelOrderBody,
): Promise<OrderDto> {
  const rules = await loadStoreRules();
  const row = await prisma.$transaction(async (tx) => {
    const found = await tx.order.findFirst({
      where: { orderNumber, userId },
      select: { id: true },
    });
    if (!found) throw notFound('Order');
    const order = await lockOrder(tx, found.id);
    if (!customerCanCancel(order, rules)) {
      throw conflict(
        order.paymentStatus !== 'UNPAID'
          ? 'This order has been paid. Contact us to cancel it.'
          : 'This order is already being prepared and can no longer be cancelled online. Contact us for help.',
      );
    }
    await applyStatusChange(tx, order, {
      to: 'CANCELLED',
      note: body.reason ? `Cancelled by customer: ${body.reason}` : 'Cancelled by customer',
      actorId: userId,
    });
    return loadOrder(tx, { id: order.id });
  });
  emailStatus(row, rules);
  return customerView(row, rules);
}

/**
 * Guest (and customer) order tracking: the order number plus the phone number
 * on the order. A wrong pair is a plain 404, so it reveals nothing.
 */
export async function trackOrder(query: TrackOrderQuery): Promise<OrderDto> {
  const [o, rules] = await Promise.all([
    prisma.order.findUnique({ where: { orderNumber: query.number }, include: orderInclude }),
    loadStoreRules(),
  ]);
  const phones = [o?.customerPhone, (o?.deliveryAddress as { phone?: string } | null)?.phone];
  if (!o || !phones.includes(query.phone)) throw notFound('Order');
  return customerView(o, rules, true);
}

// ─── Admin ───────────────────────────────────────────────────────────────────

function adminWhere(q: AdminOrdersQuery): Prisma.OrderWhereInput {
  const and: Prisma.OrderWhereInput[] = [];
  if (q.q) {
    const term = q.q;
    const digits = term.replace(/\D/g, '');
    and.push({
      OR: [
        { orderNumber: { contains: term, mode: 'insensitive' } },
        { customerName: { contains: term, mode: 'insensitive' } },
        { customerEmail: { contains: term, mode: 'insensitive' } },
        // "0712 345 678" finds 254712345678.
        ...(digits.length >= 4 ? [{ customerPhone: { contains: digits.replace(/^0/, '') } }] : []),
      ],
    });
  }
  if (q.from) and.push({ placedAt: { gte: nairobiDayRange(q.from).gte } });
  if (q.to) and.push({ placedAt: { lt: nairobiDayRange(q.to).lt } });
  return {
    AND: and,
    status: q.status?.length ? { in: q.status } : undefined,
    paymentStatus: q.paymentStatus,
    deliveryMethod: q.deliveryMethod,
    userId: q.guest === undefined ? undefined : q.guest ? null : { not: null },
  };
}

const ADMIN_SORT: Record<AdminOrdersQuery['sort'], Prisma.OrderOrderByWithRelationInput[]> = {
  newest: [{ placedAt: 'desc' }],
  oldest: [{ placedAt: 'asc' }],
  total_desc: [{ totalAmount: 'desc' }, { placedAt: 'desc' }],
  total_asc: [{ totalAmount: 'asc' }, { placedAt: 'desc' }],
};

export async function adminListOrders(
  query: AdminOrdersQuery,
): Promise<{ items: AdminOrderRowDto[]; meta: PageMeta }> {
  const where = adminWhere(query);
  const [rows, total] = await Promise.all([
    prisma.order.findMany({
      where,
      include: orderListInclude,
      orderBy: ADMIN_SORT[query.sort],
      ...toSkipTake(query),
    }),
    prisma.order.count({ where }),
  ]);
  return { items: rows.map(toAdminOrderRow), meta: buildMeta(query, total) };
}

/** Counts for the admin status tabs, plus delivered-but-unpaid orders to chase. */
export async function adminOrderCounts(): Promise<{
  byStatus: Record<string, number>;
  total: number;
  unpaidDelivered: number;
}> {
  const [groups, unpaidDelivered] = await Promise.all([
    prisma.order.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.order.count({ where: { status: 'DELIVERED', paymentStatus: 'UNPAID' } }),
  ]);
  const byStatus = Object.fromEntries(groups.map((g) => [g.status, g._count._all]));
  const total = groups.reduce((n, g) => n + g._count._all, 0);
  return { byStatus, total, unpaidDelivered };
}

function adminView(o: OrderRow, rules: StoreRules): AdminOrderDto {
  return toAdminOrderDto(o, {
    paymentInstructions: rules.paymentInstructions,
    nextStatuses: nextStatuses(o),
  });
}

export async function adminGetOrder(id: string): Promise<AdminOrderDto> {
  const [o, rules] = await Promise.all([loadOrder(prisma, { id }), loadStoreRules()]);
  return adminView(o, rules);
}

export async function updateOrderStatus(
  id: string,
  body: UpdateStatusBody,
  ctx: RequestContext,
): Promise<AdminOrderDto> {
  const rules = await loadStoreRules();
  const row = await prisma.$transaction(async (tx) => {
    const order = await lockOrder(tx, id);
    await applyStatusChange(tx, order, {
      to: body.status,
      note: body.note,
      actorId: ctx.actorId ?? null,
    });
    await audit(tx, ctx, {
      action: 'order.status',
      entityType: 'Order',
      entityId: id,
      changes: {
        before: { status: order.status },
        after: { status: body.status, note: body.note ?? null },
      },
    });
    return loadOrder(tx, { id });
  });
  emailStatus(row, rules);
  return adminView(row, rules);
}

/**
 * Staff record payments received outside the system (cash, M-Pesa to the
 * shop's till, bank transfer). PAID ↔ UNPAID corrects a mistake; REFUNDED is
 * for a paid order that was cancelled (returned goods use the REFUNDED status).
 */
export async function updateOrderPayment(
  id: string,
  body: UpdatePaymentBody,
  ctx: RequestContext,
): Promise<AdminOrderDto> {
  const rules = await loadStoreRules();
  const row = await prisma.$transaction(async (tx) => {
    const order = await lockOrder(tx, id);
    const from = order.paymentStatus;
    const to = body.paymentStatus;
    let data: Prisma.OrderUpdateInput;
    if (from === to) throw conflict(`The order is already ${to}`);
    if (to === 'PAID') {
      if (from !== 'UNPAID') throw conflict('A refunded order cannot be marked paid again');
      if (order.status === 'CANCELLED') throw conflict('A cancelled order cannot be marked paid');
      data = {
        paymentStatus: 'PAID',
        paidAt: new Date(),
        paymentReference: body.reference ?? order.paymentReference,
      };
    } else if (to === 'UNPAID') {
      if (from !== 'PAID') throw conflict('A refunded order cannot be marked unpaid');
      data = { paymentStatus: 'UNPAID', paidAt: null, paymentReference: null };
    } else {
      if (from !== 'PAID') throw conflict('Only a paid order can be refunded');
      if (order.status !== 'CANCELLED') {
        throw conflict('Cancel the order first, or set a delivered order to REFUNDED');
      }
      data = {
        paymentStatus: 'REFUNDED',
        paymentReference: body.reference ?? order.paymentReference,
      };
    }
    await tx.order.update({ where: { id }, data });
    await audit(tx, ctx, {
      action:
        to === 'PAID'
          ? 'order.mark_paid'
          : to === 'REFUNDED'
            ? 'order.refund'
            : 'order.mark_unpaid',
      entityType: 'Order',
      entityId: id,
      changes: {
        before: { paymentStatus: from, paymentReference: order.paymentReference },
        after: { paymentStatus: to, paymentReference: body.reference ?? null },
      },
    });
    return loadOrder(tx, { id });
  });
  logger.info({ orderId: id, paymentStatus: body.paymentStatus }, 'Order payment status changed');
  return adminView(row, rules);
}

export async function updateOrderNotes(
  id: string,
  body: UpdateNotesBody,
  ctx: RequestContext,
): Promise<AdminOrderDto> {
  const rules = await loadStoreRules();
  const row = await prisma.$transaction(async (tx) => {
    const order = await lockOrder(tx, id);
    await tx.order.update({ where: { id }, data: { adminNotes: body.adminNotes } });
    const changes = diff({ adminNotes: order.adminNotes }, { adminNotes: body.adminNotes });
    if (changes) {
      await audit(tx, ctx, { action: 'order.notes', entityType: 'Order', entityId: id, changes });
    }
    return loadOrder(tx, { id });
  });
  return adminView(row, rules);
}
