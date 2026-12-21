import { z } from 'zod';
import { paginationQuery } from '../../utils/pagination.ts';
import { isoDateTime, nullableText } from '../../utils/zod.ts';
import { entityId } from '../categories/categories.schema.ts';

/** Types staff can record by hand; SALE and ORDER_CANCELLED come from orders. */
export const manualType = z.enum(['RESTOCK', 'RETURN', 'DAMAGE', 'ADJUSTMENT']);
export const transactionType = z.enum([
  'RESTOCK',
  'SALE',
  'ORDER_CANCELLED',
  'RETURN',
  'ADJUSTMENT',
  'DAMAGE',
]);

const item = z
  .object({
    productId: entityId,
    /**
     * RESTOCK / RETURN add `quantity`; DAMAGE removes `quantity`;
     * ADJUSTMENT sets the counted stock (`newQuantity`) after a stock take.
     */
    type: manualType,
    quantity: z.number().int().min(1).max(1_000_000).optional(),
    newQuantity: z.number().int().min(0).max(1_000_000).optional(),
  })
  .strict()
  .refine(
    (i) => (i.type === 'ADJUSTMENT' ? i.newQuantity !== undefined : i.quantity !== undefined),
    {
      message: 'ADJUSTMENT needs newQuantity; other types need quantity',
      path: ['quantity'],
    },
  )
  .refine(
    (i) => (i.type === 'ADJUSTMENT' ? i.quantity === undefined : i.newQuantity === undefined),
    {
      message: 'Send either quantity or newQuantity, matching the type',
      path: ['newQuantity'],
    },
  );

export const adjustStockBody = z
  .object({
    /** Why, e.g. "Delivery from supplier, invoice 1182" or "Stock take 21 Dec". Required for DAMAGE and ADJUSTMENT. */
    reason: nullableText(300).optional(),
    items: z
      .array(item)
      .min(1)
      .max(100)
      .refine(
        (list) => new Set(list.map((i) => i.productId)).size === list.length,
        'Each product once',
      ),
  })
  .strict()
  .refine((b) => b.reason || b.items.every((i) => i.type === 'RESTOCK' || i.type === 'RETURN'), {
    message: 'Give a reason for damage and stock-take adjustments',
    path: ['reason'],
  });

export const transactionsQuery = paginationQuery.extend({
  productId: entityId.optional(),
  type: transactionType.optional(),
  from: isoDateTime.optional(),
  to: isoDateTime.optional(),
});

export type AdjustStockBody = z.infer<typeof adjustStockBody>;
export type TransactionsQuery = z.infer<typeof transactionsQuery>;
