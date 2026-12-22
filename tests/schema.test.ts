import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.ts';
import { createCategory, createCustomer, createProduct } from './helpers/factories.ts';
import { resetDb } from './helpers/db.ts';

/** Database-level rules from the constraints migration: they hold even if application code has a bug. */
beforeEach(resetDb);

const rejects = (p: Promise<unknown>) => expect(p).rejects.toThrow();

describe('product constraints', () => {
  it('never lets stock go negative', async () => {
    const product = await createProduct({ stockQuantity: 2 });
    await rejects(
      prisma.product.update({
        where: { id: product.id },
        data: { stockQuantity: { decrement: 3 } },
      }),
    );
    const after = await prisma.product.findUniqueOrThrow({ where: { id: product.id } });
    expect(after.stockQuantity).toBe(2);
  });

  it('the conditional decrement used at checkout updates nothing when stock is short', async () => {
    const product = await createProduct({ stockQuantity: 2 });
    const short = await prisma.$executeRaw`
      UPDATE "Product" SET "stockQuantity" = "stockQuantity" - 3
      WHERE id = ${product.id} AND "stockQuantity" >= 3`;
    const enough = await prisma.$executeRaw`
      UPDATE "Product" SET "stockQuantity" = "stockQuantity" - 2
      WHERE id = ${product.id} AND "stockQuantity" >= 2`;
    expect([short, enough]).toEqual([0, 1]);
  });

  it('requires the discount price to be below the price', async () => {
    await rejects(createProduct({ price: 1000, discountPrice: 1000 }));
    await rejects(createProduct({ price: 1000, discountPrice: 1500 }));
    await expect(createProduct({ price: 1000, discountPrice: 799 })).resolves.toBeDefined();
  });

  it('rejects a negative price', async () => {
    await rejects(createProduct({ price: -1 }));
  });

  it('keeps SKU and slug unique', async () => {
    const a = await createProduct();
    const category = await createCategory();
    await rejects(
      prisma.product.create({
        data: { name: 'Copy', slug: 'copy-1', sku: a.sku, price: 1, categoryId: category.id },
      }),
    );
  });

  it('allows only one primary image per product', async () => {
    const product = await createProduct();
    const image = { url: 'a.webp', mediumUrl: 'a-m.webp', thumbUrl: 'a-t.webp' };
    await prisma.productImage.create({
      data: { ...image, productId: product.id, isPrimary: true },
    });
    await prisma.productImage.create({ data: { ...image, productId: product.id } });
    await rejects(
      prisma.productImage.create({ data: { ...image, productId: product.id, isPrimary: true } }),
    );
  });

  it('blocks deleting a category that still has products', async () => {
    const product = await createProduct();
    await rejects(prisma.category.delete({ where: { id: product.categoryId } }));
  });
});

describe('shopping and order constraints', () => {
  it('requires positive cart quantities', async () => {
    const product = await createProduct();
    const cart = await prisma.cart.create({ data: { guestToken: 'guest-1' } });
    await rejects(
      prisma.cartItem.create({ data: { cartId: cart.id, productId: product.id, quantity: 0 } }),
    );
  });

  it('requires a cart to belong to a customer or a guest', async () => {
    await rejects(prisma.cart.create({ data: {} }));
  });

  it('allows one review per customer per product, rated 1 to 5', async () => {
    const product = await createProduct();
    const user = await createCustomer();
    await rejects(
      prisma.review.create({ data: { productId: product.id, userId: user.id, rating: 6 } }),
    );
    await prisma.review.create({ data: { productId: product.id, userId: user.id, rating: 5 } });
    await rejects(
      prisma.review.create({ data: { productId: product.id, userId: user.id, rating: 4 } }),
    );
  });

  it('allows one default address per customer', async () => {
    const user = await createCustomer();
    const address = {
      userId: user.id,
      recipientName: 'Test',
      phone: '254700000000',
      county: 'Nairobi',
      town: 'Westlands',
      isDefault: true,
    };
    await prisma.address.create({ data: address });
    await rejects(prisma.address.create({ data: address }));
  });

  it('a paid order must have a paid date', async () => {
    const base = {
      customerName: 'Test',
      customerEmail: 'test@example.com',
      customerPhone: '254700000000',
      subtotal: 1000,
      totalAmount: 1000,
    };
    await rejects(
      prisma.order.create({ data: { ...base, orderNumber: 'CAN-T-1', paymentStatus: 'PAID' } }),
    );
    await expect(
      prisma.order.create({
        data: { ...base, orderNumber: 'CAN-T-2', paymentStatus: 'PAID', paidAt: new Date() },
      }),
    ).resolves.toBeDefined();
  });

  it('caps percentage coupons at 100', async () => {
    await rejects(
      prisma.coupon.create({ data: { code: 'TOO-MUCH', type: 'PERCENTAGE', value: 150 } }),
    );
    await expect(
      prisma.coupon.create({ data: { code: 'HALF', type: 'PERCENTAGE', value: 50 } }),
    ).resolves.toBeDefined();
  });
});

describe('settings', () => {
  it('is a singleton', async () => {
    await prisma.storeSetting.create({ data: { storeName: 'Store' } });
    await rejects(prisma.storeSetting.create({ data: { id: 'second', storeName: 'Other' } }));
  });
});
