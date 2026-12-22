import { z } from 'zod';
import { email, fullName, password, phone } from '../auth/auth.schema.ts';
import { paginationQuery } from '../../utils/pagination.ts';

export const staffRole = z.enum(['SUPER_ADMIN', 'ADMIN', 'INVENTORY_MANAGER', 'ORDER_MANAGER']);
export const userStatus = z.enum(['ACTIVE', 'SUSPENDED', 'DISABLED']);

export const listStaffQuery = paginationQuery.extend({
  q: z.string().trim().max(100).optional(),
  role: staffRole.optional(),
  status: userStatus.optional(),
});

export const createStaffBody = z
  .object({
    fullName,
    email,
    phone: phone.optional(),
    role: staffRole,
    /** Optional. Without it the new staff member gets an email link to set their own password. */
    password: password.optional(),
  })
  .strict();

export const updateStaffBody = z
  .object({
    fullName: fullName.optional(),
    phone: phone.nullable().optional(),
    role: staffRole.optional(),
    status: userStatus.optional(),
  })
  .strict()
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'Nothing to update' });

export type ListStaffQuery = z.infer<typeof listStaffQuery>;
export type CreateStaffBody = z.infer<typeof createStaffBody>;
export type UpdateStaffBody = z.infer<typeof updateStaffBody>;
