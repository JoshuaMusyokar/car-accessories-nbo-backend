import bcrypt from 'bcryptjs';
import type { UserRole, UserStatus } from '../../src/generated/prisma/enums.ts';
import { prisma } from '../../src/lib/prisma.ts';

export const PASSWORD = 'Passw0rd-test';
/** Hashed once (cost 12 takes ~250 ms) and shared by every test user. */
const PASSWORD_HASH = bcrypt.hashSync(PASSWORD, 12);

let n = 0;
const next = () => `${Date.now().toString(36)}${(n++).toString(36)}`;

export async function createCategory(
  overrides: Partial<{
    name: string;
    slug: string;
    parentId: string;
    status: 'ACTIVE' | 'INACTIVE';
    sortOrder: number;
  }> = {},
) {
  const id = next();
  return prisma.category.create({
    data: {
      name: overrides.name ?? `Category ${id}`,
      slug: overrides.slug ?? `category-${id}`,
      parentId: overrides.parentId,
      status: overrides.status,
      sortOrder: overrides.sortOrder,
    },
  });
}

export async function createBrand(overrides: Partial<{ name: string; slug: string }> = {}) {
  const id = next();
  return prisma.brand.create({
    data: { name: overrides.name ?? `Brand ${id}`, slug: overrides.slug ?? `brand-${id}` },
  });
}

/** A make with the given models (slugs derived from the names). */
export async function createMake(name?: string, models: string[] = []) {
  const id = next();
  const makeName = name ?? `Make ${id}`;
  const slugOf = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return prisma.vehicleMake.create({
    data: {
      name: makeName,
      slug: slugOf(makeName),
      models: { create: models.map((m) => ({ name: m, slug: slugOf(m) })) },
    },
    include: { models: true },
  });
}

export async function createProduct(
  overrides: Partial<{
    name: string;
    slug: string;
    sku: string;
    price: number;
    discountPrice: number | null;
    discountStartsAt: Date | null;
    discountEndsAt: Date | null;
    costPrice: number;
    stockQuantity: number;
    lowStockThreshold: number | null;
    categoryId: string;
    brandId: string | null;
    status: 'DRAFT' | 'ACTIVE' | 'INACTIVE' | 'ARCHIVED';
    isUniversal: boolean;
    isFeatured: boolean;
    isBestSeller: boolean;
    soldCount: number;
    publishedAt: Date;
    fitments: { makeId: string; modelId?: string | null; yearFrom?: number; yearTo?: number }[];
  }> = {},
) {
  const id = next();
  const categoryId = overrides.categoryId ?? (await createCategory()).id;
  const { fitments, ...rest } = overrides;
  return prisma.product.create({
    data: {
      name: `Product ${id}`,
      slug: `product-${id}`,
      sku: `SKU-${id}`.toUpperCase(),
      price: 1000,
      stockQuantity: 10,
      status: 'ACTIVE',
      ...rest,
      categoryId,
      fitments: fitments?.length ? { create: fitments } : undefined,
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

export async function createCoupon(
  overrides: Partial<{
    code: string;
    type: 'PERCENTAGE' | 'FIXED_AMOUNT' | 'FREE_DELIVERY';
    value: number;
    minSubtotal: number | null;
    maxDiscount: number | null;
    startsAt: Date | null;
    endsAt: Date | null;
    usageLimit: number | null;
    perCustomerLimit: number | null;
    usedCount: number;
    isActive: boolean;
  }> = {},
) {
  return prisma.coupon.create({
    data: { code: `SAVE${next().toUpperCase()}`, type: 'PERCENTAGE', value: 10, ...overrides },
  });
}

export async function createZone(
  overrides: Partial<{
    name: string;
    county: string;
    towns: string[];
    fee: number;
    freeDeliveryThreshold: number | null;
    estimatedDaysMin: number;
    estimatedDaysMax: number;
    isActive: boolean;
  }> = {},
) {
  return prisma.deliveryZone.create({
    data: { name: `Zone ${next()}`, county: 'Nairobi', towns: ['Nairobi'], fee: 300, ...overrides },
  });
}

/** The store settings singleton (missing by default in tests). */
export async function createSettings(
  overrides: Partial<{
    allowGuestCheckout: boolean;
    pickupEnabled: boolean;
    freeDeliveryThreshold: number | null;
    paymentInstructions: string | null;
    orderAlertEmail: string | null;
    customerCancellableStatuses: ('PENDING' | 'CONFIRMED' | 'PROCESSING')[];
  }> = {},
) {
  return prisma.storeSetting.upsert({
    where: { id: 'default' },
    update: overrides,
    create: { storeName: 'Test', ...overrides },
  });
}
