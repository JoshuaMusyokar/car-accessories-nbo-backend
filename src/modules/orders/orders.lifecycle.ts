import { LINK_PATHS } from '../../config/constants.ts';
import { ROLES } from '../../config/roles.ts';
import type { Order } from '../../generated/prisma/client.ts';
import type {
  InventoryTransactionType,
  NotificationType,
  OrderStatus,
} from '../../generated/prisma/enums.ts';
import type { Db, Tx } from '../../lib/prisma.ts';
import { conflict, notFound } from '../../utils/api-error.ts';
import { formatKes, toCents } from '../../utils/money.ts';
import { recordStockChange } from '../inventory/inventory.stock.ts';

/**
 * Where an order may go next. Cancelling is possible until delivery (a
 * shipped order that comes back is cancelled); a delivered order can only be
 * refunded (returned goods). Cancelled and refunded orders are final.
 */
export const TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  PENDING: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['PROCESSING', 'CANCELLED'],
  PROCESSING: ['READY_FOR_DISPATCH', 'CANCELLED'],
  // A pickup order goes straight to DELIVERED when the customer collects it.
  READY_FOR_DISPATCH: ['SHIPPED', 'DELIVERED', 'CANCELLED'],
  SHIPPED: ['DELIVERED', 'CANCELLED'],
  DELIVERED: ['REFUNDED'],
  CANCELLED: [],
  REFUNDED: [],
};

export function nextStatuses(order: Pick<Order, 'status' | 'deliveryMethod'>): OrderStatus[] {
  const next = TRANSITIONS[order.status];
  // Pickup orders are collected, never shipped.
  return order.deliveryMethod === 'PICKUP' ? next.filter((s) => s !== 'SHIPPED') : next;
}

export async function lockOrder(tx: Tx, id: string): Promise<Order> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "Order" WHERE "id" = ${id} FOR UPDATE`;
  if (!rows.length) throw notFound('Order');
  return tx.order.findUniqueOrThrow({ where: { id } });
}

/**
 * Puts the order's items back in stock, exactly once: the first caller to set
 * stockReleasedAt does it, any later or concurrent caller does nothing.
 */
export async function releaseStock(
  tx: Tx,
  orderId: string,
  type: Extract<InventoryTransactionType, 'ORDER_CANCELLED' | 'RETURN'>,
  actorId: string | null,
): Promise<void> {
  const { count } = await tx.order.updateMany({
    where: { id: orderId, stockReleasedAt: null },
    data: { stockReleasedAt: new Date() },
  });
  if (count === 0) return;
  const items = await tx.orderItem.findMany({
    where: { orderId, productId: { not: null } },
    select: { productId: true, quantity: true },
  });
  const perProduct = new Map<string, number>();
  for (const i of items)
    perProduct.set(i.productId!, (perProduct.get(i.productId!) ?? 0) + i.quantity);
  // Same lock order as checkout and stock adjustments (by id), so they never deadlock.
  for (const productId of [...perProduct.keys()].sort()) {
    const quantity = perProduct.get(productId)!;
    const rows = await tx.$queryRaw<{ stockQuantity: number }[]>`
      UPDATE "Product"
      SET "stockQuantity" = "stockQuantity" + ${quantity},
          "soldCount" = GREATEST("soldCount" - ${quantity}, 0),
          "updatedAt" = NOW()
      WHERE "id" = ${productId}
      RETURNING "stockQuantity"`;
    const after = rows[0]?.stockQuantity;
    if (after === undefined) continue;
    await recordStockChange(tx, {
      productId,
      type,
      quantityChange: quantity,
      quantityAfter: after,
      orderId,
      createdById: actorId,
      reason: type === 'RETURN' ? 'Order refunded' : 'Order cancelled',
    });
  }
}

/** A cancelled order gives its coupon use back (usage limits count only real orders). */
export async function releaseCoupon(tx: Tx, orderId: string): Promise<void> {
  const redemption = await tx.couponRedemption.findUnique({ where: { orderId } });
  if (!redemption) return;
  await tx.couponRedemption.delete({ where: { id: redemption.id } });
  await tx.$executeRaw`
    UPDATE "Coupon" SET "usedCount" = GREATEST("usedCount" - 1, 0), "updatedAt" = NOW()
    WHERE "id" = ${redemption.couponId}`;
}

export interface StatusChange {
  to: OrderStatus;
  note?: string | null;
  actorId: string | null;
}

/**
 * Moves an order (locked by the caller) to a new status: checks the
 * transition, sets timestamps, returns stock and coupon on cancel, keeps the
 * delivery record in step, writes the history row and tells the customer.
 */
export async function applyStatusChange(tx: Tx, order: Order, change: StatusChange): Promise<void> {
  const { to } = change;
  if (!nextStatuses(order).includes(to)) {
    throw conflict(`An order that is ${order.status} cannot be moved to ${to}`, [
      { path: 'status', message: `Allowed: ${nextStatuses(order).join(', ') || 'none'}` },
    ]);
  }
  if (to === 'REFUNDED' && order.paymentStatus !== 'PAID') {
    throw conflict('Only a paid order can be refunded. Cancel unpaid orders instead.');
  }

  const now = new Date();
  await tx.order.update({
    where: { id: order.id },
    data: {
      status: to,
      cancelledAt: to === 'CANCELLED' ? now : undefined,
      deliveredAt: to === 'DELIVERED' ? now : undefined,
      paymentStatus: to === 'REFUNDED' ? 'REFUNDED' : undefined,
    },
  });
  if (to === 'CANCELLED') {
    await releaseStock(tx, order.id, 'ORDER_CANCELLED', change.actorId);
    await releaseCoupon(tx, order.id);
  }
  if (to === 'REFUNDED') await releaseStock(tx, order.id, 'RETURN', change.actorId);

  if (to === 'SHIPPED') {
    await tx.delivery.updateMany({
      where: { orderId: order.id, dispatchedAt: null },
      data: { status: 'DISPATCHED', dispatchedAt: now },
    });
  } else if (to === 'DELIVERED') {
    await tx.delivery.updateMany({
      where: { orderId: order.id },
      data: { status: 'DELIVERED', deliveredAt: now },
    });
  }

  await tx.orderStatusHistory.create({
    data: {
      orderId: order.id,
      fromStatus: order.status,
      toStatus: to,
      note: change.note ?? null,
      changedById: change.actorId,
    },
  });

  if (order.userId) {
    const message = STATUS_MESSAGES[to];
    if (message) {
      await tx.notification.create({
        data: {
          userId: order.userId,
          type: (to === 'CANCELLED' ? 'ORDER_CANCELLED' : 'ORDER_STATUS') as NotificationType,
          title: `Order ${order.orderNumber}: ${message.title}`,
          body: message.body(order),
          link: `${LINK_PATHS.accountOrders}/${order.orderNumber}`,
          data: { orderId: order.id, orderNumber: order.orderNumber, status: to },
        },
      });
    }
  }
}

/** Customer-facing wording for the statuses worth telling them about. */
export const STATUS_MESSAGES: Partial<
  Record<OrderStatus, { title: string; body: (o: Pick<Order, 'deliveryMethod'>) => string }>
> = {
  CONFIRMED: {
    title: 'confirmed',
    body: () => 'We have confirmed your order and are preparing it.',
  },
  READY_FOR_DISPATCH: {
    title: 'ready',
    body: (o) =>
      o.deliveryMethod === 'PICKUP'
        ? 'Your order is ready for collection at the shop.'
        : 'Your order is packed and will be dispatched soon.',
  },
  SHIPPED: { title: 'on the way', body: () => 'Your order has been dispatched and is on its way.' },
  DELIVERED: {
    title: 'delivered',
    body: (o) =>
      o.deliveryMethod === 'PICKUP'
        ? 'You have collected your order. Thank you for shopping with us!'
        : 'Your order has been delivered. Thank you for shopping with us!',
  },
  CANCELLED: { title: 'cancelled', body: () => 'Your order has been cancelled.' },
  REFUNDED: { title: 'refunded', body: () => 'Your order has been refunded.' },
};

/** In-app alert for everyone who handles orders. */
export async function notifyNewOrder(
  db: Db,
  order: Pick<Order, 'id' | 'orderNumber' | 'customerName' | 'totalAmount' | 'deliveryMethod'>,
  itemCount: number,
  place: string | null,
): Promise<void> {
  const staff = await db.user.findMany({
    where: { role: { in: [...ROLES.orders] }, status: 'ACTIVE' },
    select: { id: true },
  });
  if (!staff.length) return;
  const where = order.deliveryMethod === 'PICKUP' ? 'pickup' : `delivery to ${place ?? 'customer'}`;
  await db.notification.createMany({
    data: staff.map((u) => ({
      userId: u.id,
      type: 'NEW_ORDER' as const,
      title: `New order ${order.orderNumber}`,
      body: `${order.customerName} · ${itemCount} item${itemCount === 1 ? '' : 's'} · ${formatKes(toCents(order.totalAmount))} · ${where}`,
      link: `/orders/${order.id}`,
      data: { orderId: order.id, orderNumber: order.orderNumber },
    })),
  });
}
