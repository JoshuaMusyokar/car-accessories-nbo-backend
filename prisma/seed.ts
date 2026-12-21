/**
 * Idempotent seed: safe to run repeatedly (creates what is missing, never
 * overwrites what the admin has edited).
 *
 *   npm run db:seed                     super admin, categories, brands, vehicles,
 *                                       delivery zones, store settings, banners
 *   npm run db:seed -- --demo           also ~30 sample products (SKUs start with DEMO-)
 *   npm run db:seed -- --remove-demo    deletes the sample products before go-live
 *
 * Super admin: SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD (and optional SEED_ADMIN_NAME).
 */
import { pathToFileURL } from 'node:url';
import { PrismaPg } from '@prisma/adapter-pg';
import bcrypt from 'bcryptjs';
import { PrismaClient } from '../src/generated/prisma/client.ts';
import { slugify } from '../src/utils/slug.ts';
import {
  BANNERS,
  BRANDS,
  CATEGORIES,
  DELIVERY_ZONES,
  DEMO_PRODUCTS,
  FEATURED_MAKES,
  STORE_SETTINGS,
  VEHICLES,
} from './seed-data.ts';

export const DEMO_SKU_PREFIX = 'DEMO-';
const BCRYPT_COST = 12;

export interface SeedOptions {
  demo?: boolean;
  removeDemo?: boolean;
  admin?: { email?: string; password?: string; name?: string };
  log?: (message: string) => void;
}

export interface SeedSummary {
  admin: 'created' | 'exists' | 'skipped';
  categories: number;
  brands: number;
  makes: number;
  models: number;
  zones: number;
  banners: number;
  demoProducts: number;
  removedDemoProducts: number;
}

export async function seed(prisma: PrismaClient, options: SeedOptions = {}): Promise<SeedSummary> {
  const log = options.log ?? (() => {});
  if (options.demo && options.removeDemo) throw new Error('Pass either --demo or --remove-demo');

  const summary: SeedSummary = {
    admin: await seedAdmin(prisma, options.admin ?? {}, log),
    ...(await seedCatalogue(prisma, log)),
    zones: await seedZones(prisma, log),
    banners: await seedContent(prisma, log),
    demoProducts: 0,
    removedDemoProducts: 0,
  };
  if (options.demo) summary.demoProducts = await seedDemoProducts(prisma, log);
  if (options.removeDemo) summary.removedDemoProducts = await removeDemoProducts(prisma, log);
  return summary;
}

async function seedAdmin(
  prisma: PrismaClient,
  admin: NonNullable<SeedOptions['admin']>,
  log: (m: string) => void,
): Promise<SeedSummary['admin']> {
  const email = admin.email?.trim().toLowerCase();
  const password = admin.password;
  if (!email || !password) {
    log('! SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD not set: skipping the super admin');
    return 'skipped';
  }
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    log(`✓ Super admin ${email} already exists (password unchanged)`);
    return 'exists';
  }
  if (password.length < 10) throw new Error('SEED_ADMIN_PASSWORD must be at least 10 characters');
  await prisma.user.create({
    data: {
      email,
      fullName: admin.name?.trim() || 'Store Owner',
      role: 'SUPER_ADMIN',
      passwordHash: await bcrypt.hash(password, BCRYPT_COST),
      emailVerifiedAt: new Date(),
    },
  });
  log(`✓ Created super admin ${email}`);
  return 'created';
}

async function seedCatalogue(prisma: PrismaClient, log: (m: string) => void) {
  let categories = 0;
  for (const [index, c] of CATEGORIES.entries()) {
    const parent = await prisma.category.upsert({
      where: { slug: slugify(c.name) },
      update: {},
      create: {
        name: c.name,
        slug: slugify(c.name),
        description: c.description,
        isFeatured: c.isFeatured ?? false,
        sortOrder: index,
      },
    });
    categories++;
    for (const [childIndex, name] of (c.children ?? []).entries()) {
      await prisma.category.upsert({
        where: { slug: slugify(name) },
        update: {},
        create: { name, slug: slugify(name), parentId: parent.id, sortOrder: childIndex },
      });
      categories++;
    }
  }

  for (const name of BRANDS) {
    await prisma.brand.upsert({
      where: { name },
      update: {},
      create: { name, slug: slugify(name) },
    });
  }

  let models = 0;
  for (const [index, [makeName, modelNames]] of Object.entries(VEHICLES).entries()) {
    const featured = FEATURED_MAKES.indexOf(makeName);
    const make = await prisma.vehicleMake.upsert({
      where: { name: makeName },
      update: {},
      create: {
        name: makeName,
        slug: slugify(makeName),
        isFeatured: featured >= 0,
        sortOrder: featured >= 0 ? featured : FEATURED_MAKES.length + index,
      },
    });
    for (const name of modelNames) {
      await prisma.vehicleModel.upsert({
        where: { makeId_name: { makeId: make.id, name } },
        update: {},
        create: { makeId: make.id, name, slug: slugify(name) },
      });
      models++;
    }
  }
  const makes = Object.keys(VEHICLES).length;
  log(`✓ ${categories} categories, ${BRANDS.length} brands, ${makes} makes, ${models} models`);
  return { categories, brands: BRANDS.length, makes, models };
}

async function seedZones(prisma: PrismaClient, log: (m: string) => void): Promise<number> {
  for (const [index, z] of DELIVERY_ZONES.entries()) {
    await prisma.deliveryZone.upsert({
      where: { name: z.name },
      update: {},
      create: {
        name: z.name,
        county: z.county,
        towns: z.towns,
        description: z.description,
        fee: z.fee,
        estimatedDaysMin: z.daysMin,
        estimatedDaysMax: z.daysMax,
        sortOrder: index,
      },
    });
  }
  log(`✓ ${DELIVERY_ZONES.length} delivery zones`);
  return DELIVERY_ZONES.length;
}

async function seedContent(prisma: PrismaClient, log: (m: string) => void): Promise<number> {
  await prisma.storeSetting.upsert({
    where: { id: 'default' },
    update: {},
    create: { id: 'default', ...STORE_SETTINGS },
  });
  // Banners have no natural key: only add them to an empty table.
  if ((await prisma.banner.count()) === 0) {
    await prisma.banner.createMany({
      data: BANNERS.map((b, sortOrder) => ({ ...b, sortOrder })),
    });
  }
  log('✓ Store settings and banners');
  return prisma.banner.count();
}

async function seedDemoProducts(prisma: PrismaClient, log: (m: string) => void): Promise<number> {
  const categories = new Map(
    (await prisma.category.findMany({ select: { id: true, name: true } })).map((c) => [
      c.name,
      c.id,
    ]),
  );
  const brands = new Map(
    (await prisma.brand.findMany({ select: { id: true, name: true } })).map((b) => [b.name, b.id]),
  );
  const makes = await prisma.vehicleMake.findMany({ include: { models: true } });

  let created = 0;
  for (const [index, p] of DEMO_PRODUCTS.entries()) {
    const sku = `${DEMO_SKU_PREFIX}${String(index + 1).padStart(3, '0')}`;
    if (await prisma.product.findUnique({ where: { sku } })) continue;
    const categoryId = categories.get(p.category);
    if (!categoryId) throw new Error(`Demo product "${p.name}": unknown category ${p.category}`);

    const fitments = (p.fits ?? []).map(([makeName, modelName]) => {
      const make = makes.find((m) => m.name === makeName);
      const model = modelName ? make?.models.find((m) => m.name === modelName) : undefined;
      if (!make || (modelName && !model)) {
        throw new Error(`Demo product "${p.name}": unknown vehicle ${makeName} ${modelName ?? ''}`);
      }
      return { makeId: make.id, modelId: model?.id ?? null };
    });

    await prisma.$transaction(async (tx) => {
      const product = await tx.product.create({
        data: {
          name: p.name,
          slug: slugify(p.name),
          sku,
          shortDescription: p.short,
          description: p.short,
          price: p.price,
          discountPrice: p.discountPrice ?? null,
          categoryId,
          brandId: p.brand ? (brands.get(p.brand) ?? null) : null,
          stockQuantity: p.stock,
          status: 'ACTIVE',
          publishedAt: new Date(),
          isFeatured: p.featured ?? false,
          isBestSeller: p.bestSeller ?? false,
          badge: p.badge ?? null,
          isUniversal: fitments.length === 0,
          specs: p.specs
            ? Object.entries(p.specs).map(([label, value]) => ({ label, value }))
            : undefined,
          fitments: fitments.length ? { create: fitments } : undefined,
        },
      });
      // Opening stock goes through the ledger like any other stock change.
      if (p.stock > 0) {
        await tx.inventoryTransaction.create({
          data: {
            productId: product.id,
            type: 'RESTOCK',
            quantityChange: p.stock,
            quantityAfter: p.stock,
            reason: 'Opening stock (demo data)',
          },
        });
      }
    });
    created++;
  }
  log(`✓ ${created} demo products created (${DEMO_PRODUCTS.length - created} already present)`);
  return created;
}

async function removeDemoProducts(prisma: PrismaClient, log: (m: string) => void): Promise<number> {
  const { count } = await prisma.product.deleteMany({
    where: { sku: { startsWith: DEMO_SKU_PREFIX } },
  });
  log(`✓ Removed ${count} demo products`);
  return count;
}

// ─── CLI ─────────────────────────────────────────────────────────────────────

async function main() {
  try {
    process.loadEnvFile();
  } catch {
    // rely on the environment
  }
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is not set');
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  try {
    await seed(prisma, {
      demo: process.argv.includes('--demo'),
      removeDemo: process.argv.includes('--remove-demo'),
      admin: {
        email: process.env.SEED_ADMIN_EMAIL,
        password: process.env.SEED_ADMIN_PASSWORD,
        name: process.env.SEED_ADMIN_NAME,
      },
      log: (m) => console.log(m),
    });
    console.log('Seed complete');
  } finally {
    await prisma.$disconnect();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
