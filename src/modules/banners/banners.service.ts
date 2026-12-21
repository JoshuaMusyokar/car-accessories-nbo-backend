import type { Banner, Prisma } from '../../generated/prisma/client.ts';
import type { BannerPlacement } from '../../generated/prisma/enums.ts';
import { audit, diff, type RequestContext } from '../../lib/audit.ts';
import { prisma, type Db, type Tx } from '../../lib/prisma.ts';
import { deleteImage, deleteImages, saveImage } from '../../lib/storage.ts';
import { badRequest, notFound } from '../../utils/api-error.ts';
import {
  toAdminBanner,
  toPublicBanner,
  type AdminBannerDto,
  type PublicBannerDto,
} from './banners.mapper.ts';
import type {
  CreateBannerBody,
  ImageVariantQuery,
  ListBannersQuery,
  ReorderBannersBody,
  UpdateBannerBody,
} from './banners.schema.ts';

const order = [
  { placement: 'asc' as const },
  { sortOrder: 'asc' as const },
  { createdAt: 'asc' as const },
];

/** Live banners for the storefront: active, inside their window, in display order. */
export async function liveBanners(
  placement: BannerPlacement,
  db: Db = prisma,
): Promise<PublicBannerDto[]> {
  const now = new Date();
  const rows = await db.banner.findMany({
    where: {
      placement,
      isActive: true,
      AND: [
        { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
        { OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
      ],
    },
    orderBy: order,
  });
  return rows.map(toPublicBanner);
}

export async function listBanners(query: ListBannersQuery): Promise<AdminBannerDto[]> {
  const rows = await prisma.banner.findMany({
    where: { placement: query.placement },
    orderBy: order,
  });
  return rows.map(toAdminBanner);
}

async function getRow(db: Db, id: string): Promise<Banner> {
  const b = await db.banner.findUnique({ where: { id } });
  if (!b) throw notFound('Banner');
  return b;
}

export async function getBanner(id: string): Promise<AdminBannerDto> {
  return toAdminBanner(await getRow(prisma, id));
}

async function checkWindow(b: { startsAt: Date | null; endsAt: Date | null }) {
  if (b.startsAt && b.endsAt && b.startsAt >= b.endsAt) {
    throw badRequest('Invalid dates', [{ path: 'endsAt', message: 'Must be after the start' }]);
  }
}

export async function createBanner(
  body: CreateBannerBody,
  ctx: RequestContext,
): Promise<AdminBannerDto> {
  return prisma.$transaction(async (tx) => {
    const placement = body.placement ?? 'HERO';
    const last = await tx.banner.aggregate({ where: { placement }, _max: { sortOrder: true } });
    const banner = await tx.banner.create({
      data: { ...body, placement, sortOrder: (last._max.sortOrder ?? -1) + 1 },
    });
    await audit(tx, ctx, {
      action: 'banner.create',
      entityType: 'Banner',
      entityId: banner.id,
      changes: { after: { title: banner.title, placement } },
    });
    return toAdminBanner(banner);
  });
}

export async function updateBanner(
  id: string,
  body: UpdateBannerBody,
  ctx: RequestContext,
): Promise<AdminBannerDto> {
  return prisma.$transaction(async (tx) => {
    const before = await getRow(tx, id);
    await checkWindow({
      startsAt: body.startsAt === undefined ? before.startsAt : body.startsAt,
      endsAt: body.endsAt === undefined ? before.endsAt : body.endsAt,
    });
    const data: Prisma.BannerUpdateInput = { ...body };
    // Moving to another placement puts it last there.
    if (body.placement && body.placement !== before.placement) {
      const last = await tx.banner.aggregate({
        where: { placement: body.placement },
        _max: { sortOrder: true },
      });
      data.sortOrder = (last._max.sortOrder ?? -1) + 1;
    }
    const banner = await tx.banner.update({ where: { id }, data });
    const changes = diff(
      before as unknown as Record<string, unknown>,
      body as Record<string, unknown>,
    );
    if (changes) {
      await audit(tx, ctx, {
        action: 'banner.update',
        entityType: 'Banner',
        entityId: id,
        changes: changes as unknown as Prisma.InputJsonValue,
      });
    }
    return toAdminBanner(banner);
  });
}

export async function reorderBanners(
  body: ReorderBannersBody,
  ctx: RequestContext,
): Promise<AdminBannerDto[]> {
  await prisma.$transaction(async (tx: Tx) => {
    const rows = await tx.banner.findMany({
      where: { placement: body.placement },
      select: { id: true },
    });
    const given = new Set(body.ids);
    if (
      given.size !== body.ids.length ||
      given.size !== rows.length ||
      rows.some((r) => !given.has(r.id))
    ) {
      throw badRequest(`Send every ${body.placement} banner exactly once`);
    }
    for (const [sortOrder, id] of body.ids.entries()) {
      await tx.banner.update({ where: { id }, data: { sortOrder } });
    }
    await audit(tx, ctx, {
      action: 'banner.reorder',
      entityType: 'Banner',
      changes: { placement: body.placement, ids: body.ids },
    });
  });
  return listBanners({ placement: body.placement });
}

export async function deleteBanner(id: string, ctx: RequestContext): Promise<void> {
  const banner = await prisma.$transaction(async (tx) => {
    const b = await getRow(tx, id);
    await tx.banner.delete({ where: { id } });
    await audit(tx, ctx, {
      action: 'banner.delete',
      entityType: 'Banner',
      entityId: id,
      changes: { before: { title: b.title } },
    });
    return b;
  });
  await deleteImages([banner.imageUrl, banner.mobileImageUrl]);
}

const column = (q: ImageVariantQuery) => (q.variant === 'mobile' ? 'mobileImageUrl' : 'imageUrl');

export async function setBannerImage(
  id: string,
  query: ImageVariantQuery,
  file: Buffer,
  ctx: RequestContext,
): Promise<AdminBannerDto> {
  const before = await getRow(prisma, id);
  const stored = await saveImage(file, 'banners');
  const key = column(query);
  try {
    await prisma.$transaction(async (tx) => {
      await tx.banner.update({ where: { id }, data: { [key]: stored.url } });
      await audit(tx, ctx, {
        action: 'banner.image',
        entityType: 'Banner',
        entityId: id,
        changes: { variant: query.variant },
      });
    });
  } catch (err) {
    await deleteImage(stored.url);
    throw err;
  }
  await deleteImage(before[key]);
  return getBanner(id);
}

export async function removeBannerImage(
  id: string,
  query: ImageVariantQuery,
  ctx: RequestContext,
): Promise<AdminBannerDto> {
  const before = await getRow(prisma, id);
  const key = column(query);
  if (before[key]) {
    await prisma.$transaction(async (tx) => {
      await tx.banner.update({ where: { id }, data: { [key]: null } });
      await audit(tx, ctx, {
        action: 'banner.image_remove',
        entityType: 'Banner',
        entityId: id,
        changes: { variant: query.variant },
      });
    });
    await deleteImage(before[key]);
  }
  return getBanner(id);
}
