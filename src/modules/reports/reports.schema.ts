import { z } from 'zod';

/** A Nairobi calendar day, YYYY-MM-DD. */
const day = z.iso.date();

export const rangeQuery = z.object({
  /** First Nairobi day included. Default: 29 days before `to`. */
  from: day.optional(),
  /** Last Nairobi day included. Default: today. At most 366 days after `from`. */
  to: day.optional(),
});

export const salesQuery = rangeQuery.extend({
  groupBy: z.enum(['day', 'week', 'month']).default('day'),
});

export const bestSellersQuery = rangeQuery.extend({
  by: z.enum(['quantity', 'revenue']).default('quantity'),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});

export const monthlyQuery = z.object({
  /** Calendar year. Default: the current year in Nairobi. */
  year: z.coerce.number().int().min(2020).max(2100).optional(),
});

export const customersReportQuery = salesQuery;

export type RangeQuery = z.infer<typeof rangeQuery>;
export type SalesQuery = z.infer<typeof salesQuery>;
export type BestSellersQuery = z.infer<typeof bestSellersQuery>;
export type MonthlyQuery = z.infer<typeof monthlyQuery>;
export type CustomersReportQuery = z.infer<typeof customersReportQuery>;
export type GroupBy = SalesQuery['groupBy'];
