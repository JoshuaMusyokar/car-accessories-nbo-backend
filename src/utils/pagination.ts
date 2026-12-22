import { z } from 'zod';
import { PAGINATION } from '../config/constants.ts';

export const paginationQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(PAGINATION.maxLimit).default(PAGINATION.defaultLimit),
});

export type PaginationInput = z.infer<typeof paginationQuery>;

export interface PageMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export function toSkipTake({ page, limit }: PaginationInput): { skip: number; take: number } {
  return { skip: (page - 1) * limit, take: limit };
}

export function buildMeta({ page, limit }: PaginationInput, total: number): PageMeta {
  return { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) };
}
