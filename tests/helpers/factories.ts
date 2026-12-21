import bcrypt from 'bcryptjs';
import type { UserRole, UserStatus } from '../../src/generated/prisma/enums.ts';
import { prisma } from '../../src/lib/prisma.ts';

export const PASSWORD = 'Passw0rd-test';
/** Hashed once (cost 12 takes ~250 ms) and shared by every test user. */
const PASSWORD_HASH = bcrypt.hashSync(PASSWORD, 12);

let n = 0;
const next = () => `${Date.now().toString(36)}${(n++).toString(36)}`;

export async function createCategory(overrides: { name?: string; parentId?: string } = {}) {
  const id = next();
  return prisma.category.create({
    data: {
      name: overrides.name ?? `Category ${id}`,
      slug: `category-${id}`,
      parentId: overrides.parentId,
    },
  });
}

export async function createProduct(
  overrides: Partial<{
    price: number;
    discountPrice: number | null;
    stockQuantity: number;
    categoryId: string;
    status: 'DRAFT' | 'ACTIVE' | 'INACTIVE' | 'ARCHIVED';
  }> = {},
) {
  const id = next();
  const categoryId = overrides.categoryId ?? (await createCategory()).id;
  return prisma.product.create({
    data: {
      name: `Product ${id}`,
      slug: `product-${id}`,
      sku: `SKU-${id}`.toUpperCase(),
      price: overrides.price ?? 1000,
      discountPrice: overrides.discountPrice ?? null,
      stockQuantity: overrides.stockQuantity ?? 10,
      status: overrides.status ?? 'ACTIVE',
      categoryId,
    },
  });
}

export async function createUser(
  overrides: Partial<{
    role: UserRole;
    status: UserStatus;
    email: string;
    phone: string | null;
    fullName: string;
    verified: boolean;
  }> = {},
) {
  const id = next();
  return prisma.user.create({
    data: {
      fullName: overrides.fullName ?? `User ${id}`,
      email: overrides.email ?? `user-${id}@example.com`,
      phone: overrides.phone === undefined ? null : overrides.phone,
      role: overrides.role ?? 'CUSTOMER',
      status: overrides.status ?? 'ACTIVE',
      passwordHash: PASSWORD_HASH,
      emailVerifiedAt: overrides.verified === false ? null : new Date(),
    },
  });
}

export const createCustomer = () => createUser({ role: 'CUSTOMER' });
export const createStaff = (role: UserRole = 'SUPER_ADMIN', status: UserStatus = 'ACTIVE') =>
  createUser({ role, status });
