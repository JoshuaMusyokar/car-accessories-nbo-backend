import type { Prisma } from '../../generated/prisma/client.ts';
import { audit, type RequestContext } from '../../lib/audit.ts';
import { prisma } from '../../lib/prisma.ts';
import { conflict, notFound } from '../../utils/api-error.ts';
import { buildMeta, toSkipTake, type PageMeta } from '../../utils/pagination.ts';
import { stockStatus, type StockStatus } from '../../utils/pricing.ts';
import {
  toTransactionDto,
  transactionInclude,
  type InventoryTransactionDto,
} from './inventory.mapper.ts';
import type { AdjustStockBody, TransactionsQuery } from './inventory.schema.ts';
import {
  getLowStockDefault,
  notifyLowStock,
  recordStockChange,
  type StockMovement,
} from './inventory.stock.ts';

export interface AdjustmentResult {
  productId: string;
  name: string;
  sku: string;
  before: number;
  after: number;
  change: number;
  stockStatus: StockStatus;
}

interface LockedProduct {
  id: string;
  name: string;
  sku: string;
  stockQuantity: number;
  lowStockThreshold: number | null;
}

/**
 * Records deliveries, returns, damage and stock-take corrections. The rows are
 * locked (in id order, so two adjustments never deadlock), every change writes
 * a ledger row, stock can never go below zero, and crossing the low-stock line
 * notifies the stock team. All items succeed or none do.
 */
export async function adjustStock(
  body: AdjustStockBody,
  ctx: RequestContext,
): Promise<AdjustmentResult[]> {
  return prisma.$transaction(async (tx) => {
    const ids = body.items.map((i) => i.productId);
    const locked = await tx.$queryRaw<LockedProduct[]>`
      SELECT "id", "name", "sku", "stockQuantity", "lowStockThreshold"
      FROM "Product" WHERE "id" = ANY(${ids}) ORDER BY "id" FOR UPDATE`;
    const byId = new Map(locked.map((p) => [p.id, p]));
    const missing = ids.filter((id) => !byId.has(id));
    if (missing.length) throw notFound(`Product ${missing.join(', ')}`);

    const lowStockDefault = await getLowStockDefault(tx);
    const results: AdjustmentResult[] = [];
    const movements: StockMovement[] = [];

    for (const item of body.items) {
      const p = byId.get(item.productId)!;
      const before = p.stockQuantity;
      const change =
        item.type === 'ADJUSTMENT'
          ? item.newQuantity! - before
          : item.type === 'DAMAGE'
            ? -item.quantity!
            : item.quantity!;
      const after = before + change;
      if (after < 0) {
        throw conflict(
          `${p.name} (${p.sku}) has only ${before} in stock; cannot remove ${-change}.`,
        );
      }
      const threshold = p.lowStockThreshold ?? lowStockDefault;
      if (change !== 0) {
        await tx.product.update({ where: { id: p.id }, data: { stockQuantity: after } });
        await recordStockChange(tx, {
          productId: p.id,
          type: item.type,
          quantityChange: change,
          quantityAfter: after,
          reason: body.reason ?? null,
          createdById: ctx.actorId,
        });
        movements.push({ productId: p.id, name: p.name, sku: p.sku, before, after, threshold });
      }
      results.push({
        productId: p.id,
        name: p.name,
        sku: p.sku,
        before,
        after,
        change,
        stockStatus: stockStatus(after, threshold),
      });
    }

    await notifyLowStock(tx, movements);
    await audit(tx, ctx, {
      action: 'inventory.adjust',
      entityType: 'Product',
      entityId: ids.length === 1 ? ids[0] : undefined,
      changes: {
        reason: body.reason ?? null,
        items: results.map((r) => ({ productId: r.productId, before: r.before, after: r.after })),
      },
    });
    return results;
  });
}

export async function listTransactions(
  query: TransactionsQuery,
): Promise<{ items: InventoryTransactionDto[]; meta: PageMeta }> {
  const where: Prisma.InventoryTransactionWhereInput = {
    ...(query.productId ? { productId: query.productId } : {}),
    ...(query.type ? { type: query.type } : {}),
    ...(query.from || query.to
      ? {
          createdAt: {
            ...(query.from ? { gte: query.from } : {}),
            ...(query.to ? { lt: query.to } : {}),
          },
        }
      : {}),
  };
  const [rows, total] = await prisma.$transaction([
    prisma.inventoryTransaction.findMany({
      where,
      include: transactionInclude,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...toSkipTake(query),
    }),
    prisma.inventoryTransaction.count({ where }),
  ]);
  return { items: rows.map(toTransactionDto), meta: buildMeta(query, total) };
}
