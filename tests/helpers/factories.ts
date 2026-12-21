import { prisma } from '../../src/lib/prisma.ts';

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

export async function createCustomer() {
  const id = next();
  return prisma.user.create({
    data: {
      fullName: `Customer ${id}`,
      email: `customer-${id}@example.com`,
      passwordHash: 'not-a-real-hash',
    },
  });
}
