import { IMAGES } from '../../config/constants.ts';
import { audit, type RequestContext } from '../../lib/audit.ts';
import { prisma, type Db } from '../../lib/prisma.ts';
import { deleteImage, deleteImages, saveImage, type StoredImage } from '../../lib/storage.ts';
import { badRequest, notFound } from '../../utils/api-error.ts';
import { toAdminImageDto, type AdminImageDto } from '../products/products.mapper.ts';
import type { ReorderImagesBody, UpdateImageBody } from './product-images.schema.ts';

async function images(db: Db, productId: string): Promise<AdminImageDto[]> {
  const rows = await db.productImage.findMany({
    where: { productId },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
  });
  return rows.map(toAdminImageDto);
}

/** Locks the product row so concurrent uploads cannot exceed the image limit. */
async function lockProduct(db: Db, productId: string): Promise<void> {
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "Product" WHERE "id" = ${productId} FOR UPDATE`;
  if (rows.length === 0) throw notFound('Product');
}

async function getImage(db: Db, productId: string, imageId: string) {
  const image = await db.productImage.findFirst({ where: { id: imageId, productId } });
  if (!image) throw notFound('Image');
  return image;
}

export async function listImages(productId: string): Promise<AdminImageDto[]> {
  if (!(await prisma.product.findUnique({ where: { id: productId }, select: { id: true } }))) {
    throw notFound('Product');
  }
  return images(prisma, productId);
}

const tooMany = (existing: number) =>
  badRequest(
    `A product can have at most ${IMAGES.maxPerProduct} images (it has ${existing}). Delete some first.`,
  );

/**
 * Converts the uploads to WebP (1600/800/400 px), then adds them after the
 * existing images. The first image of a product becomes its main image.
 */
export async function uploadImages(
  productId: string,
  files: Buffer[],
  ctx: RequestContext,
): Promise<AdminImageDto[]> {
  const existing = await prisma.productImage.count({ where: { productId } });
  if (!(await prisma.product.findUnique({ where: { id: productId }, select: { id: true } }))) {
    throw notFound('Product');
  }
  if (existing + files.length > IMAGES.maxPerProduct) throw tooMany(existing);

  const stored: StoredImage[] = [];
  try {
    // One at a time: Sharp is memory-hungry and the server is small.
    for (const file of files) stored.push(await saveImage(file, 'products'));
    return await prisma.$transaction(async (tx) => {
      await lockProduct(tx, productId);
      const current = await tx.productImage.findMany({
        where: { productId },
        select: { isPrimary: true, sortOrder: true },
      });
      if (current.length + stored.length > IMAGES.maxPerProduct) throw tooMany(current.length);
      const hasPrimary = current.some((i) => i.isPrimary);
      const nextOrder = current.reduce((max, i) => Math.max(max, i.sortOrder + 1), 0);
      await tx.productImage.createMany({
        data: stored.map((s, i) => ({
          productId,
          ...s,
          isPrimary: !hasPrimary && i === 0,
          sortOrder: nextOrder + i,
        })),
      });
      await audit(tx, ctx, {
        action: 'product.images_upload',
        entityType: 'Product',
        entityId: productId,
        changes: { added: stored.length },
      });
      return images(tx, productId);
    });
  } catch (err) {
    await deleteImages(stored.map((s) => s.url));
    throw err;
  }
}

export async function updateImage(
  productId: string,
  imageId: string,
  body: UpdateImageBody,
  ctx: RequestContext,
): Promise<AdminImageDto[]> {
  return prisma.$transaction(async (tx) => {
    await getImage(tx, productId, imageId);
    await tx.productImage.update({ where: { id: imageId }, data: { alt: body.alt } });
    await audit(tx, ctx, {
      action: 'product.image_update',
      entityType: 'Product',
      entityId: productId,
      changes: { imageId, alt: body.alt },
    });
    return images(tx, productId);
  });
}

/** Makes this the main image (shown on product cards). */
export async function setPrimary(
  productId: string,
  imageId: string,
  ctx: RequestContext,
): Promise<AdminImageDto[]> {
  return prisma.$transaction(async (tx) => {
    await lockProduct(tx, productId);
    await getImage(tx, productId, imageId);
    // Clear first: a unique index allows only one primary image per product.
    await tx.productImage.updateMany({ where: { productId }, data: { isPrimary: false } });
    await tx.productImage.update({ where: { id: imageId }, data: { isPrimary: true } });
    await audit(tx, ctx, {
      action: 'product.image_primary',
      entityType: 'Product',
      entityId: productId,
      changes: { imageId },
    });
    return images(tx, productId);
  });
}

export async function reorderImages(
  productId: string,
  body: ReorderImagesBody,
  ctx: RequestContext,
): Promise<AdminImageDto[]> {
  return prisma.$transaction(async (tx) => {
    await lockProduct(tx, productId);
    const current = await tx.productImage.findMany({ where: { productId }, select: { id: true } });
    const expected = new Set(current.map((i) => i.id));
    const given = new Set(body.imageIds);
    if (
      given.size !== body.imageIds.length ||
      given.size !== expected.size ||
      body.imageIds.some((id) => !expected.has(id))
    ) {
      throw badRequest("Send every one of the product's images exactly once");
    }
    for (const [sortOrder, id] of body.imageIds.entries()) {
      await tx.productImage.update({ where: { id }, data: { sortOrder } });
    }
    await audit(tx, ctx, {
      action: 'product.images_reorder',
      entityType: 'Product',
      entityId: productId,
      changes: { imageIds: body.imageIds },
    });
    return images(tx, productId);
  });
}

/** Deletes the image and its files; if it was the main image, the next one takes over. */
export async function removeImage(
  productId: string,
  imageId: string,
  ctx: RequestContext,
): Promise<AdminImageDto[]> {
  const { image, list } = await prisma.$transaction(async (tx) => {
    await lockProduct(tx, productId);
    const image = await getImage(tx, productId, imageId);
    await tx.productImage.delete({ where: { id: imageId } });
    if (image.isPrimary) {
      const next = await tx.productImage.findFirst({
        where: { productId },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      });
      if (next) await tx.productImage.update({ where: { id: next.id }, data: { isPrimary: true } });
    }
    await audit(tx, ctx, {
      action: 'product.image_delete',
      entityType: 'Product',
      entityId: productId,
      changes: { imageId },
    });
    return { image, list: await images(tx, productId) };
  });
  await deleteImage(image.url);
  return list;
}
