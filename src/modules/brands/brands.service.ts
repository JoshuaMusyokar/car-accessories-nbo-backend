import type { Brand, Prisma } from '../../generated/prisma/client.ts';
import { audit, diff, type RequestContext } from '../../lib/audit.ts';
import { prisma, type Db } from '../../lib/prisma.ts';
import { deleteImage, saveImage } from '../../lib/storage.ts';
import { conflict, notFound } from '../../utils/api-error.ts';
import { ensureUniqueSlug } from '../../utils/slug.ts';
import {
  toAdminBrand,
  toPublicBrand,
  type AdminBrandDto,
  type PublicBrandDto,
} from './brands.mapper.ts';
import type {
  AdminBrandsQuery,
  CreateBrandBody,
  PublicBrandsQuery,
  UpdateBrandBody,
} from './brands.schema.ts';

async function productCounts(where: Prisma.ProductWhereInput): Promise<Map<string, number>> {
  const rows = await prisma.product.groupBy({
    by: ['brandId'],
    where: { ...where, brandId: { not: null } },
    _count: { _all: true },
  });
  return new Map(rows.map((r) => [r.brandId!, r._count._all]));
}

export async function publicList(query: PublicBrandsQuery): Promise<PublicBrandDto[]> {
  const brands = await prisma.brand.findMany({
    where: {
      status: 'ACTIVE',
      ...(query.featured !== undefined ? { isFeatured: query.featured } : {}),
    },
    orderBy: { name: 'asc' },
  });
  const counts = await productCounts({ status: 'ACTIVE' });
  return brands.map((b) => toPublicBrand(b, counts.get(b.id) ?? 0));
}

export async function publicDetail(slug: string): Promise<PublicBrandDto> {
  const brand = await prisma.brand.findUnique({ where: { slug } });
  if (!brand || brand.status !== 'ACTIVE') throw notFound('Brand');
  const count = await prisma.product.count({ where: { brandId: brand.id, status: 'ACTIVE' } });
  return toPublicBrand(brand, count);
}

export async function adminList(query: AdminBrandsQuery): Promise<AdminBrandDto[]> {
  const brands = await prisma.brand.findMany({
    where: {
      ...(query.status ? { status: query.status } : {}),
      ...(query.q ? { name: { contains: query.q, mode: 'insensitive' } } : {}),
    },
    orderBy: { name: 'asc' },
  });
  const counts = await productCounts({});
  return brands.map((b) => toAdminBrand(b, counts.get(b.id) ?? 0));
}

async function getBrand(db: Db, id: string): Promise<Brand> {
  const brand = await db.brand.findUnique({ where: { id } });
  if (!brand) throw notFound('Brand');
  return brand;
}

export async function adminGet(id: string): Promise<AdminBrandDto> {
  const brand = await getBrand(prisma, id);
  return toAdminBrand(brand, await prisma.product.count({ where: { brandId: id } }));
}

async function assertUnique(db: Db, field: 'name' | 'slug', value: string, exceptId?: string) {
  const clash = await db.brand.findFirst({
    where: {
      [field]: { equals: value, mode: 'insensitive' },
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
    select: { id: true },
  });
  if (clash) {
    throw conflict(`A brand with this ${field} already exists`, [
      { path: field, message: 'Must be unique' },
    ]);
  }
}

export async function createBrand(
  body: CreateBrandBody,
  ctx: RequestContext,
): Promise<AdminBrandDto> {
  const brand = await prisma.$transaction(async (tx) => {
    await assertUnique(tx, 'name', body.name);
    let slug = body.slug;
    if (slug) await assertUnique(tx, 'slug', slug);
    else {
      slug = await ensureUniqueSlug(
        body.name,
        async (s) => (await tx.brand.count({ where: { slug: s } })) > 0,
      );
    }
    const brand = await tx.brand.create({ data: { ...body, slug } });
    await audit(tx, ctx, {
      action: 'brand.create',
      entityType: 'Brand',
      entityId: brand.id,
      changes: { name: brand.name, slug },
    });
    return brand;
  });
  return toAdminBrand(brand, 0);
}

export async function updateBrand(
  id: string,
  body: UpdateBrandBody,
  ctx: RequestContext,
): Promise<AdminBrandDto> {
  await prisma.$transaction(async (tx) => {
    const before = await getBrand(tx, id);
    if (body.name && body.name.toLowerCase() !== before.name.toLowerCase()) {
      await assertUnique(tx, 'name', body.name, id);
    }
    if (body.slug && body.slug !== before.slug) await assertUnique(tx, 'slug', body.slug, id);
    await tx.brand.update({ where: { id }, data: body });
    const changes = diff(before, body);
    if (changes) {
      await audit(tx, ctx, {
        action: 'brand.update',
        entityType: 'Brand',
        entityId: id,
        changes: changes as Prisma.InputJsonValue,
      });
    }
  });
  return adminGet(id);
}

/** Only a brand without products can be deleted; otherwise deactivate it. */
export async function deleteBrand(id: string, ctx: RequestContext): Promise<void> {
  const brand = await prisma.$transaction(async (tx) => {
    const brand = await getBrand(tx, id);
    const products = await tx.product.count({ where: { brandId: id } });
    if (products > 0) {
      throw conflict(
        `This brand has ${products} product${products === 1 ? '' : 's'}. Deactivate it instead, or change their brand first.`,
      );
    }
    await tx.brand.delete({ where: { id } });
    await audit(tx, ctx, {
      action: 'brand.delete',
      entityType: 'Brand',
      entityId: id,
      changes: { name: brand.name },
    });
    return brand;
  });
  await deleteImage(brand.logoUrl);
}

export async function setBrandLogo(
  id: string,
  file: Buffer,
  ctx: RequestContext,
): Promise<AdminBrandDto> {
  const before = await getBrand(prisma, id);
  const stored = await saveImage(file, 'brands');
  try {
    await prisma.$transaction(async (tx) => {
      await tx.brand.update({ where: { id }, data: { logoUrl: stored.url } });
      await audit(tx, ctx, { action: 'brand.logo', entityType: 'Brand', entityId: id });
    });
  } catch (err) {
    await deleteImage(stored.url);
    throw err;
  }
  await deleteImage(before.logoUrl);
  return adminGet(id);
}

export async function removeBrandLogo(id: string, ctx: RequestContext): Promise<AdminBrandDto> {
  const before = await getBrand(prisma, id);
  if (before.logoUrl) {
    await prisma.$transaction(async (tx) => {
      await tx.brand.update({ where: { id }, data: { logoUrl: null } });
      await audit(tx, ctx, { action: 'brand.logo_remove', entityType: 'Brand', entityId: id });
    });
    await deleteImage(before.logoUrl);
  }
  return adminGet(id);
}
