import { CATALOG } from '../../config/constants.ts';
import type { Category, Prisma } from '../../generated/prisma/client.ts';
import { audit, diff, type RequestContext } from '../../lib/audit.ts';
import { prisma, type Db } from '../../lib/prisma.ts';
import { deleteImage, saveImage } from '../../lib/storage.ts';
import { badRequest, conflict, notFound } from '../../utils/api-error.ts';
import { ensureUniqueSlug } from '../../utils/slug.ts';
import {
  toAdminNode,
  toAdminTree,
  toPublicDetail,
  toPublicTree,
  type AdminCategoryNode,
  type PublicCategoryDetail,
  type PublicCategoryNode,
} from './categories.mapper.ts';
import type {
  CreateCategoryBody,
  DeleteCategoryQuery,
  ReorderCategoriesBody,
  UpdateCategoryBody,
} from './categories.schema.ts';
import { loadCategoryIndex, rollUpCounts, type CategoryIndex } from './categories.tree.ts';

async function directCounts(
  db: Db,
  where: Prisma.ProductWhereInput = {},
): Promise<Map<string, number>> {
  const rows = await db.product.groupBy({ by: ['categoryId'], where, _count: { _all: true } });
  return new Map(rows.map((r) => [r.categoryId, r._count._all]));
}

/** Active products per visible category, rolled up to parents. */
async function publicCounts(index: CategoryIndex): Promise<Map<string, number>> {
  const direct = await directCounts(prisma, { status: 'ACTIVE' });
  for (const id of direct.keys()) if (!index.isVisible(id)) direct.delete(id);
  return rollUpCounts(index, direct);
}

// ─── Public ──────────────────────────────────────────────────────────────────

export async function publicTree(): Promise<PublicCategoryNode[]> {
  const index = await loadCategoryIndex();
  return toPublicTree(index, await publicCounts(index));
}

export async function publicDetail(slug: string): Promise<PublicCategoryDetail> {
  const index = await loadCategoryIndex();
  const category = index.bySlug.get(slug);
  if (!category || !index.isVisible(category.id)) throw notFound('Category');
  return toPublicDetail(category, index, await publicCounts(index));
}

// ─── Admin ───────────────────────────────────────────────────────────────────

export async function adminTree(): Promise<AdminCategoryNode[]> {
  const index = await loadCategoryIndex();
  const direct = await directCounts(prisma);
  return toAdminTree(index, direct, rollUpCounts(index, direct));
}

export async function adminGet(id: string): Promise<AdminCategoryNode> {
  const index = await loadCategoryIndex();
  const category = index.byId.get(id);
  if (!category) throw notFound('Category');
  const direct = await directCounts(prisma);
  const total = rollUpCounts(index, direct);
  const children = index.children(id).map((c) => toAdminNode(c, direct, total));
  return toAdminNode(category, direct, total, children);
}

async function getCategory(db: Db, id: string): Promise<Category> {
  const category = await db.category.findUnique({ where: { id } });
  if (!category) throw notFound('Category');
  return category;
}

/** Postgres treats NULL parents as distinct, so top-level name clashes are checked here. */
async function assertNameFree(db: Db, name: string, parentId: string | null, exceptId?: string) {
  const clash = await db.category.findFirst({
    where: {
      parentId,
      name: { equals: name, mode: 'insensitive' },
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
    select: { id: true },
  });
  if (clash) {
    throw conflict('A category with this name already exists here', [
      { path: 'name', message: 'Must be unique within its parent' },
    ]);
  }
}

async function assertSlugFree(db: Db, slug: string, exceptId?: string) {
  const clash = await db.category.findFirst({
    where: { slug, ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { id: true },
  });
  if (clash) throw conflict('This slug is already used', [{ path: 'slug', message: 'Taken' }]);
}

/** The new parent must exist, must not be the category or under it, and the tree stays ≤ 3 levels. */
function assertParent(index: CategoryIndex, parentId: string | null, selfId?: string) {
  if (parentId === null) return;
  if (!index.byId.has(parentId)) {
    throw badRequest('Parent category not found', [{ path: 'parentId', message: 'Not found' }]);
  }
  if (selfId && index.descendantIds(selfId).includes(parentId)) {
    throw badRequest('A category cannot be moved under itself', [
      { path: 'parentId', message: 'Would create a loop' },
    ]);
  }
  const levels = index.depth(parentId) + 1 + (selfId ? index.height(selfId) : 0);
  if (levels > CATALOG.maxCategoryDepth) {
    throw badRequest(`Categories can be at most ${CATALOG.maxCategoryDepth} levels deep`, [
      { path: 'parentId', message: 'Too deep' },
    ]);
  }
}

export async function createCategory(
  body: CreateCategoryBody,
  ctx: RequestContext,
): Promise<AdminCategoryNode> {
  const parentId = body.parentId ?? null;
  const created = await prisma.$transaction(async (tx) => {
    assertParent(await loadCategoryIndex(tx), parentId);
    await assertNameFree(tx, body.name, parentId);
    let slug = body.slug;
    if (slug) await assertSlugFree(tx, slug);
    else {
      slug = await ensureUniqueSlug(
        body.name,
        async (s) => (await tx.category.count({ where: { slug: s } })) > 0,
      );
    }
    const category = await tx.category.create({ data: { ...body, parentId, slug } });
    await audit(tx, ctx, {
      action: 'category.create',
      entityType: 'Category',
      entityId: category.id,
      changes: { name: category.name, slug, parentId },
    });
    return category;
  });
  return adminGet(created.id);
}

export async function updateCategory(
  id: string,
  body: UpdateCategoryBody,
  ctx: RequestContext,
): Promise<AdminCategoryNode> {
  await prisma.$transaction(async (tx) => {
    const before = await getCategory(tx, id);
    const parentId = body.parentId === undefined ? before.parentId : body.parentId;
    if (body.parentId !== undefined && body.parentId !== before.parentId) {
      assertParent(await loadCategoryIndex(tx), parentId, id);
    }
    if (body.name !== undefined || parentId !== before.parentId) {
      await assertNameFree(tx, body.name ?? before.name, parentId, id);
    }
    if (body.slug && body.slug !== before.slug) await assertSlugFree(tx, body.slug, id);

    const data = { ...body, parentId };
    await tx.category.update({ where: { id }, data });
    const changes = diff(before, data);
    if (changes) {
      await audit(tx, ctx, {
        action: 'category.update',
        entityType: 'Category',
        entityId: id,
        changes: changes as Prisma.InputJsonValue,
      });
    }
  });
  return adminGet(id);
}

export async function reorderCategories(
  body: ReorderCategoriesBody,
  ctx: RequestContext,
): Promise<AdminCategoryNode[]> {
  await prisma.$transaction(async (tx) => {
    const siblings = await tx.category.findMany({
      where: { parentId: body.parentId },
      select: { id: true },
    });
    const expected = new Set(siblings.map((s) => s.id));
    const given = new Set(body.ids);
    if (given.size !== body.ids.length || given.size !== expected.size) {
      throw badRequest('Send every subcategory of this parent exactly once');
    }
    for (const id of body.ids) {
      if (!expected.has(id)) throw badRequest('Send every subcategory of this parent exactly once');
    }
    for (const [sortOrder, id] of body.ids.entries()) {
      await tx.category.update({ where: { id }, data: { sortOrder } });
    }
    await audit(tx, ctx, {
      action: 'category.reorder',
      entityType: 'Category',
      entityId: body.parentId ?? undefined,
      changes: { ids: body.ids },
    });
  });
  return adminTree();
}

/**
 * Deletes an empty category. Subcategories must be moved or deleted first;
 * products can be moved in the same step with `reassignTo`.
 */
export async function deleteCategory(
  id: string,
  query: DeleteCategoryQuery,
  ctx: RequestContext,
): Promise<void> {
  const category = await prisma.$transaction(async (tx) => {
    const category = await getCategory(tx, id);
    const children = await tx.category.count({ where: { parentId: id } });
    if (children > 0) {
      throw conflict(
        `This category has ${children} subcategor${children === 1 ? 'y' : 'ies'}. Move or delete them first.`,
      );
    }
    const products = await tx.product.count({ where: { categoryId: id } });
    if (products > 0) {
      if (!query.reassignTo) {
        throw conflict(
          `This category has ${products} product${products === 1 ? '' : 's'}. Move them to another category first (reassignTo).`,
        );
      }
      if (query.reassignTo === id) throw badRequest('Choose a different category to move to');
      await getCategory(tx, query.reassignTo).catch(() => {
        throw badRequest('The category to move products to was not found', [
          { path: 'reassignTo', message: 'Not found' },
        ]);
      });
      await tx.product.updateMany({
        where: { categoryId: id },
        data: { categoryId: query.reassignTo },
      });
    }
    await tx.category.delete({ where: { id } });
    await audit(tx, ctx, {
      action: 'category.delete',
      entityType: 'Category',
      entityId: id,
      changes: { name: category.name, productsMovedTo: products ? query.reassignTo : undefined },
    });
    return category;
  });
  await deleteImage(category.imageUrl);
}

export async function setCategoryImage(
  id: string,
  file: Buffer,
  ctx: RequestContext,
): Promise<AdminCategoryNode> {
  const before = await getCategory(prisma, id);
  const stored = await saveImage(file, 'categories');
  try {
    await prisma.$transaction(async (tx) => {
      await tx.category.update({ where: { id }, data: { imageUrl: stored.url } });
      await audit(tx, ctx, { action: 'category.image', entityType: 'Category', entityId: id });
    });
  } catch (err) {
    await deleteImage(stored.url);
    throw err;
  }
  await deleteImage(before.imageUrl);
  return adminGet(id);
}

export async function removeCategoryImage(
  id: string,
  ctx: RequestContext,
): Promise<AdminCategoryNode> {
  const before = await getCategory(prisma, id);
  if (before.imageUrl) {
    await prisma.$transaction(async (tx) => {
      await tx.category.update({ where: { id }, data: { imageUrl: null } });
      await audit(tx, ctx, {
        action: 'category.image_remove',
        entityType: 'Category',
        entityId: id,
      });
    });
    await deleteImage(before.imageUrl);
  }
  return adminGet(id);
}
