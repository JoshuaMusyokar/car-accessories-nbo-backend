import { DEFAULT_LOW_STOCK_THRESHOLD } from '../../config/constants.ts';
import { ROLES } from '../../config/roles.ts';
import type { InventoryTransactionType } from '../../generated/prisma/enums.ts';
import { logger } from '../../lib/logger.ts';
import { prisma, type Db } from '../../lib/prisma.ts';

/**
 * Stock helpers shared by product management, inventory adjustments and
 * (later) checkout and order cancellation. Every change to stockQuantity
 * writes a ledger row through `recordStockChange`.
 */

export async function getLowStockDefault(db: Db = prisma): Promise<number> {
  const settings = await db.storeSetting.findUnique({
    where: { id: 'default' },
    select: { defaultLowStockThreshold: true },
  });
  return settings?.defaultLowStockThreshold ?? DEFAULT_LOW_STOCK_THRESHOLD;
}

export interface StockChange {
  productId: string;
  type: InventoryTransactionType;
  /** Signed: positive adds stock. */
  quantityChange: number;
  quantityAfter: number;
  reason?: string | null;
  orderId?: string | null;
  createdById?: string | null;
}

export async function recordStockChange(db: Db, change: StockChange): Promise<void> {
  await db.inventoryTransaction.create({
    data: {
      productId: change.productId,
      type: change.type,
      quantityChange: change.quantityChange,
      quantityAfter: change.quantityAfter,
      reason: change.reason ?? null,
      orderId: change.orderId ?? null,
      createdById: change.createdById ?? null,
    },
  });
}

export interface StockMovement {
  productId: string;
  name: string;
  sku: string;
  before: number;
  after: number;
  /** The product's own threshold or the store default. */
  threshold: number;
}

/**
 * Alerts when stock drops to or below the threshold, or runs out. Only the
 * movement that crosses the line alerts, so a product already low does not
 * notify again on every sale.
 */
export function crossesLowStock(m: StockMovement): 'LOW' | 'OUT' | null {
  if (m.after >= m.before) return null;
  if (m.after <= 0) return 'OUT';
  if (m.before > m.threshold && m.after <= m.threshold) return 'LOW';
  return null;
}

/** In-app notifications for every active staff member who manages stock. */
export async function notifyLowStock(db: Db, movements: StockMovement[]): Promise<number> {
  const alerts = movements.flatMap((m) => {
    const kind = crossesLowStock(m);
    return kind ? [{ m, kind }] : [];
  });
  if (alerts.length === 0) return 0;
  const recipients = await db.user.findMany({
    where: { role: { in: [...ROLES.catalog] }, status: 'ACTIVE' },
    select: { id: true },
  });
  if (recipients.length === 0) return 0;
  await db.notification.createMany({
    data: recipients.flatMap((user) =>
      alerts.map(({ m, kind }) => ({
        userId: user.id,
        type: 'LOW_STOCK' as const,
        title: kind === 'OUT' ? `Out of stock: ${m.name}` : `Low stock: ${m.name}`,
        body:
          kind === 'OUT'
            ? `${m.sku} has run out. Restock it or it stays unavailable on the shop.`
            : `${m.sku} is down to ${m.after} (alert level ${m.threshold}).`,
        link: `/products/${m.productId}`,
        data: { productId: m.productId, stock: m.after, threshold: m.threshold },
      })),
    ),
  });
  logger.info({ products: alerts.map((a) => a.m.productId) }, 'Low-stock alerts sent');
  return alerts.length;
}
