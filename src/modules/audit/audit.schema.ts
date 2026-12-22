import { z } from 'zod';
import { paginationQuery } from '../../utils/pagination.ts';

const day = z.iso.date();

export const auditQuery = paginationQuery.extend({
  /** e.g. "Product", "Order", "User". */
  entityType: z.string().trim().min(1).max(50).optional(),
  entityId: z.string().trim().min(1).max(64).optional(),
  actorId: z.string().trim().min(1).max(64).optional(),
  /** Exact action ("order.mark_paid") or a prefix ending in a dot ("order."). */
  action: z
    .string()
    .trim()
    .regex(/^[a-z_]+(\.[a-z_]*)?$/, 'An action such as order.status, or a prefix such as order.')
    .optional(),
  /** Nairobi days, inclusive. */
  from: day.optional(),
  to: day.optional(),
});

export type AuditQuery = z.infer<typeof auditQuery>;
