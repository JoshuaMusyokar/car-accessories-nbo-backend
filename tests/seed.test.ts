import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.ts';
import { seed } from '../prisma/seed.ts';
import { DEMO_PRODUCTS } from '../prisma/seed-data.ts';
import { resetDb } from './helpers/db.ts';

const admin = { email: 'Owner@Example.com', password: 'a-long-password' };

describe('seed', () => {
  beforeAll(resetDb);

  it('creates the super admin, reference data and demo products', async () => {
    const summary = await seed(prisma, { demo: true, admin });
    expect(summary.admin).toBe('created');
    expect(summary.demoProducts).toBe(DEMO_PRODUCTS.length);

    const owner = await prisma.user.findUniqueOrThrow({ where: { email: 'owner@example.com' } });
    expect(owner.role).toBe('SUPER_ADMIN');
    expect(owner.passwordHash).not.toContain('a-long-password');

    const settings = await prisma.storeSetting.findUniqueOrThrow({ where: { id: 'default' } });
    expect(settings.currency).toBe('KES');
    expect(await prisma.deliveryZone.count()).toBeGreaterThan(0);

    // Every demo product with stock has a matching opening-stock ledger row.
    const stocked = await prisma.product.findMany({ where: { stockQuantity: { gt: 0 } } });
    const ledger = await prisma.inventoryTransaction.findMany();
    expect(ledger).toHaveLength(stocked.length);

    // Vehicle-specific products are not universal and carry fitment rows.
    const markX = await prisma.product.findFirstOrThrow({
      where: { name: { contains: 'Mark X' } },
      include: { fitments: { include: { model: true } } },
    });
    expect(markX.isUniversal).toBe(false);
    expect(markX.fitments[0]?.model?.name).toBe('Mark X');
  });

  it('is idempotent: a second run changes nothing', async () => {
    const before = await Promise.all([
      prisma.category.count(),
      prisma.product.count(),
      prisma.vehicleModel.count(),
      prisma.banner.count(),
      prisma.inventoryTransaction.count(),
    ]);
    const summary = await seed(prisma, { demo: true, admin });
    expect(summary.admin).toBe('exists');
    expect(summary.demoProducts).toBe(0);
    const after = await Promise.all([
      prisma.category.count(),
      prisma.product.count(),
      prisma.vehicleModel.count(),
      prisma.banner.count(),
      prisma.inventoryTransaction.count(),
    ]);
    expect(after).toEqual(before);
  });

  it('removes only demo products', async () => {
    const category = await prisma.category.findFirstOrThrow();
    await prisma.product.create({
      data: {
        name: 'Real product',
        slug: 'real-product',
        sku: 'REAL-1',
        price: 100,
        categoryId: category.id,
      },
    });
    const summary = await seed(prisma, { removeDemo: true, admin });
    expect(summary.removedDemoProducts).toBe(DEMO_PRODUCTS.length);
    expect(await prisma.product.count()).toBe(1);
  });

  it('refuses a short admin password', async () => {
    await expect(
      seed(prisma, { admin: { email: 'new@example.com', password: 'short' } }),
    ).rejects.toThrow('at least 10 characters');
  });
});
