import type { Prisma } from '../../generated/prisma/client.ts';

export const transactionInclude = {
  product: { select: { id: true, name: true, sku: true } },
  createdBy: { select: { id: true, fullName: true } },
  order: { select: { id: true, orderNumber: true } },
} satisfies Prisma.InventoryTransactionInclude;

type TransactionRow = Prisma.InventoryTransactionGetPayload<{ include: typeof transactionInclude }>;

export interface InventoryTransactionDto {
  id: string;
  type: TransactionRow['type'];
  quantityChange: number;
  quantityAfter: number;
  reason: string | null;
  product: { id: string; name: string; sku: string };
  /** Null for system changes (orders, seed). */
  createdBy: { id: string; fullName: string } | null;
  order: { id: string; orderNumber: string } | null;
  createdAt: string;
}

export function toTransactionDto(t: TransactionRow): InventoryTransactionDto {
  return {
    id: t.id,
    type: t.type,
    quantityChange: t.quantityChange,
    quantityAfter: t.quantityAfter,
    reason: t.reason,
    product: t.product,
    createdBy: t.createdBy,
    order: t.order,
    createdAt: t.createdAt.toISOString(),
  };
}
