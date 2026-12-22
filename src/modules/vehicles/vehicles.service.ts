import type { Prisma, VehicleMake, VehicleModel } from '../../generated/prisma/client.ts';
import { audit, diff, type RequestContext } from '../../lib/audit.ts';
import { prisma, type Db } from '../../lib/prisma.ts';
import { deleteImage, saveImage } from '../../lib/storage.ts';
import { conflict, notFound } from '../../utils/api-error.ts';
import { ensureUniqueSlug } from '../../utils/slug.ts';
import {
  toAdminMake,
  toAdminModel,
  toPublicMake,
  toPublicModel,
  type AdminMakeDto,
  type AdminModelDto,
  type PublicMakeDto,
  type PublicModelDto,
} from './vehicles.mapper.ts';
import type {
  CreateMakeBody,
  CreateModelBody,
  MakesQuery,
  UpdateMakeBody,
  UpdateModelBody,
} from './vehicles.schema.ts';

const makeOrder = [
  { sortOrder: 'asc' },
  { name: 'asc' },
] satisfies Prisma.VehicleMakeOrderByWithRelationInput[];

// ─── Public ──────────────────────────────────────────────────────────────────

export async function publicMakes(query: MakesQuery): Promise<PublicMakeDto[]> {
  const makes = await prisma.vehicleMake.findMany({
    where: query.featured !== undefined ? { isFeatured: query.featured } : {},
    orderBy: makeOrder,
    include: { _count: { select: { models: true } } },
  });
  return makes.map(toPublicMake);
}

export async function publicModels(makeSlug: string): Promise<PublicModelDto[]> {
  const make = await prisma.vehicleMake.findUnique({
    where: { slug: makeSlug },
    include: { models: { orderBy: { name: 'asc' } } },
  });
  if (!make) throw notFound('Vehicle make');
  return make.models.map(toPublicModel);
}

// ─── Admin: makes ────────────────────────────────────────────────────────────

const adminMakeInclude = {
  _count: { select: { models: true, fitments: true } },
} satisfies Prisma.VehicleMakeInclude;

export async function adminMakes(): Promise<AdminMakeDto[]> {
  const makes = await prisma.vehicleMake.findMany({
    orderBy: makeOrder,
    include: adminMakeInclude,
  });
  return makes.map(toAdminMake);
}

async function getMake(db: Db, id: string): Promise<VehicleMake> {
  const make = await db.vehicleMake.findUnique({ where: { id } });
  if (!make) throw notFound('Vehicle make');
  return make;
}

export async function adminMake(id: string): Promise<AdminMakeDto> {
  const make = await prisma.vehicleMake.findUnique({ where: { id }, include: adminMakeInclude });
  if (!make) throw notFound('Vehicle make');
  return toAdminMake(make);
}

async function assertMakeUnique(db: Db, field: 'name' | 'slug', value: string, exceptId?: string) {
  const clash = await db.vehicleMake.findFirst({
    where: {
      [field]: { equals: value, mode: 'insensitive' },
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
    select: { id: true },
  });
  if (clash) {
    throw conflict(`A make with this ${field} already exists`, [
      { path: field, message: 'Must be unique' },
    ]);
  }
}

export async function createMake(body: CreateMakeBody, ctx: RequestContext): Promise<AdminMakeDto> {
  const make = await prisma.$transaction(async (tx) => {
    await assertMakeUnique(tx, 'name', body.name);
    let slug = body.slug;
    if (slug) await assertMakeUnique(tx, 'slug', slug);
    else {
      slug = await ensureUniqueSlug(
        body.name,
        async (s) => (await tx.vehicleMake.count({ where: { slug: s } })) > 0,
      );
    }
    const make = await tx.vehicleMake.create({ data: { ...body, slug } });
    await audit(tx, ctx, {
      action: 'vehicle_make.create',
      entityType: 'VehicleMake',
      entityId: make.id,
      changes: { name: make.name, slug },
    });
    return make;
  });
  return adminMake(make.id);
}

export async function updateMake(
  id: string,
  body: UpdateMakeBody,
  ctx: RequestContext,
): Promise<AdminMakeDto> {
  await prisma.$transaction(async (tx) => {
    const before = await getMake(tx, id);
    if (body.name && body.name.toLowerCase() !== before.name.toLowerCase()) {
      await assertMakeUnique(tx, 'name', body.name, id);
    }
    if (body.slug && body.slug !== before.slug) await assertMakeUnique(tx, 'slug', body.slug, id);
    await tx.vehicleMake.update({ where: { id }, data: body });
    const changes = diff(before, body);
    if (changes) {
      await audit(tx, ctx, {
        action: 'vehicle_make.update',
        entityType: 'VehicleMake',
        entityId: id,
        changes: changes as Prisma.InputJsonValue,
      });
    }
  });
  return adminMake(id);
}

/** Deletes a make and its models, unless any product lists them as a fit. */
export async function deleteMake(id: string, ctx: RequestContext): Promise<void> {
  const make = await prisma.$transaction(async (tx) => {
    const make = await getMake(tx, id);
    const fitments = await tx.productFitment.count({ where: { makeId: id } });
    if (fitments > 0) {
      throw conflict(
        `${fitments} product fitment${fitments === 1 ? '' : 's'} use this make. Remove them from the products first.`,
      );
    }
    const models = await tx.vehicleModel.deleteMany({ where: { makeId: id } });
    await tx.vehicleMake.delete({ where: { id } });
    await audit(tx, ctx, {
      action: 'vehicle_make.delete',
      entityType: 'VehicleMake',
      entityId: id,
      changes: { name: make.name, modelsDeleted: models.count },
    });
    return make;
  });
  await deleteImage(make.logoUrl);
}

export async function setMakeLogo(
  id: string,
  file: Buffer,
  ctx: RequestContext,
): Promise<AdminMakeDto> {
  const before = await getMake(prisma, id);
  const stored = await saveImage(file, 'makes');
  try {
    await prisma.$transaction(async (tx) => {
      await tx.vehicleMake.update({ where: { id }, data: { logoUrl: stored.url } });
      await audit(tx, ctx, {
        action: 'vehicle_make.logo',
        entityType: 'VehicleMake',
        entityId: id,
      });
    });
  } catch (err) {
    await deleteImage(stored.url);
    throw err;
  }
  await deleteImage(before.logoUrl);
  return adminMake(id);
}

export async function removeMakeLogo(id: string, ctx: RequestContext): Promise<AdminMakeDto> {
  const before = await getMake(prisma, id);
  if (before.logoUrl) {
    await prisma.$transaction(async (tx) => {
      await tx.vehicleMake.update({ where: { id }, data: { logoUrl: null } });
      await audit(tx, ctx, {
        action: 'vehicle_make.logo_remove',
        entityType: 'VehicleMake',
        entityId: id,
      });
    });
    await deleteImage(before.logoUrl);
  }
  return adminMake(id);
}

// ─── Admin: models ───────────────────────────────────────────────────────────

const modelInclude = {
  _count: { select: { fitments: true } },
} satisfies Prisma.VehicleModelInclude;

export async function adminModels(makeId: string): Promise<AdminModelDto[]> {
  await getMake(prisma, makeId);
  const models = await prisma.vehicleModel.findMany({
    where: { makeId },
    orderBy: { name: 'asc' },
    include: modelInclude,
  });
  return models.map(toAdminModel);
}

async function getModel(db: Db, id: string): Promise<VehicleModel> {
  const model = await db.vehicleModel.findUnique({ where: { id } });
  if (!model) throw notFound('Vehicle model');
  return model;
}

async function assertModelUnique(
  db: Db,
  makeId: string,
  field: 'name' | 'slug',
  value: string,
  exceptId?: string,
) {
  const clash = await db.vehicleModel.findFirst({
    where: {
      makeId,
      [field]: { equals: value, mode: 'insensitive' },
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
    select: { id: true },
  });
  if (clash) {
    throw conflict(`This make already has a model with this ${field}`, [
      { path: field, message: 'Must be unique within the make' },
    ]);
  }
}

export async function createModel(
  makeId: string,
  body: CreateModelBody,
  ctx: RequestContext,
): Promise<AdminModelDto> {
  const model = await prisma.$transaction(async (tx) => {
    await getMake(tx, makeId);
    await assertModelUnique(tx, makeId, 'name', body.name);
    let slug = body.slug;
    if (slug) await assertModelUnique(tx, makeId, 'slug', slug);
    else {
      slug = await ensureUniqueSlug(
        body.name,
        async (s) => (await tx.vehicleModel.count({ where: { makeId, slug: s } })) > 0,
      );
    }
    const model = await tx.vehicleModel.create({
      data: { makeId, name: body.name, slug },
      include: modelInclude,
    });
    await audit(tx, ctx, {
      action: 'vehicle_model.create',
      entityType: 'VehicleModel',
      entityId: model.id,
      changes: { makeId, name: model.name, slug },
    });
    return model;
  });
  return toAdminModel(model);
}

export async function updateModel(
  id: string,
  body: UpdateModelBody,
  ctx: RequestContext,
): Promise<AdminModelDto> {
  const model = await prisma.$transaction(async (tx) => {
    const before = await getModel(tx, id);
    if (body.name && body.name.toLowerCase() !== before.name.toLowerCase()) {
      await assertModelUnique(tx, before.makeId, 'name', body.name, id);
    }
    if (body.slug && body.slug !== before.slug) {
      await assertModelUnique(tx, before.makeId, 'slug', body.slug, id);
    }
    const after = await tx.vehicleModel.update({
      where: { id },
      data: body,
      include: modelInclude,
    });
    const changes = diff(before, body);
    if (changes) {
      await audit(tx, ctx, {
        action: 'vehicle_model.update',
        entityType: 'VehicleModel',
        entityId: id,
        changes: changes as Prisma.InputJsonValue,
      });
    }
    return after;
  });
  return toAdminModel(model);
}

export async function deleteModel(id: string, ctx: RequestContext): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const model = await getModel(tx, id);
    const fitments = await tx.productFitment.count({ where: { modelId: id } });
    if (fitments > 0) {
      throw conflict(
        `${fitments} product fitment${fitments === 1 ? '' : 's'} use this model. Remove them from the products first.`,
      );
    }
    await tx.vehicleModel.delete({ where: { id } });
    await audit(tx, ctx, {
      action: 'vehicle_model.delete',
      entityType: 'VehicleModel',
      entityId: id,
      changes: { makeId: model.makeId, name: model.name },
    });
  });
}
