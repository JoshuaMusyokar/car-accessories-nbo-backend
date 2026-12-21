import { z } from 'zod';
import { paginationQuery } from '../../utils/pagination.ts';

export const customerStatus = z.enum(['ACTIVE', 'SUSPENDED', 'DISABLED']);

export const listCustomersQuery = paginationQuery.extend({
  /** Name, email or phone (any common Kenyan format). */
  q: z.string().trim().min(1).max(100).optional(),
  status: customerStatus.optional(),
  sort: z
    .enum(['newest', 'oldest', 'name', 'most_orders', 'top_spenders', 'recent_order'])
    .default('newest'),
});

export const customerStatusBody = z
  .object({
    status: customerStatus,
    /** Kept in the audit log only. */
    reason: z.string().trim().max(500).optional(),
  })
  .strict();

export type ListCustomersQuery = z.infer<typeof listCustomersQuery>;
export type CustomerStatusBody = z.infer<typeof customerStatusBody>;
