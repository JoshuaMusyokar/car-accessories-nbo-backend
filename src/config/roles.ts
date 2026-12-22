import type { UserRole } from '../generated/prisma/enums.ts';

/** Everyone who may sign in to the admin dashboard. */
export const STAFF_ROLES: readonly UserRole[] = [
  'SUPER_ADMIN',
  'ADMIN',
  'INVENTORY_MANAGER',
  'ORDER_MANAGER',
];

export const isStaffRole = (role: UserRole): boolean => STAFF_ROLES.includes(role);

/**
 * Role groups used by route guards (see the permissions table in docs/ARCHITECTURE.md).
 * SUPER_ADMIN is in every group.
 */
export const ROLES = {
  /** Staff accounts and roles. */
  superAdmin: ['SUPER_ADMIN'],
  /** Settings, delivery zones, coupons, customers, reports. */
  management: ['SUPER_ADMIN', 'ADMIN'],
  /** Products, categories, brands, images, stock, review moderation. */
  catalog: ['SUPER_ADMIN', 'ADMIN', 'INVENTORY_MANAGER'],
  /** Orders, deliveries, marking orders paid. */
  orders: ['SUPER_ADMIN', 'ADMIN', 'ORDER_MANAGER'],
  /** Any staff member (read access to shared admin data). */
  staff: STAFF_ROLES,
} as const satisfies Record<string, readonly UserRole[]>;
