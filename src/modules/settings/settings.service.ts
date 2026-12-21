import { Prisma } from '../../generated/prisma/client.ts';
import { audit, diff, type RequestContext } from '../../lib/audit.ts';
import { prisma } from '../../lib/prisma.ts';
import { deleteImage, saveImage } from '../../lib/storage.ts';
import { toCents, toDecimal } from '../../utils/money.ts';
import {
  DEFAULT_STORE_NAME,
  toAdminSettings,
  toPublicSettings,
  type AdminSettingsDto,
  type PublicSettingsDto,
} from './settings.mapper.ts';
import type { UpdateSettingsBody } from './settings.schema.ts';

const ID = 'default';
const load = () => prisma.storeSetting.findUnique({ where: { id: ID } });

export async function publicSettings(): Promise<PublicSettingsDto> {
  return toPublicSettings(await load());
}

export async function adminSettings(): Promise<AdminSettingsDto> {
  return toAdminSettings(await load());
}

const json = (v: unknown) =>
  v === undefined ? undefined : v === null ? Prisma.DbNull : (v as Prisma.InputJsonValue);

/** Partial update of the singleton (created on first save if the seed has not run). */
export async function updateSettings(
  body: UpdateSettingsBody,
  ctx: RequestContext,
): Promise<AdminSettingsDto> {
  const { openingHours, socialLinks, freeDeliveryThreshold, customerCancellableStatuses, ...rest } =
    body;
  const data = {
    ...rest,
    openingHours: json(openingHours),
    socialLinks: json(socialLinks),
    freeDeliveryThreshold:
      freeDeliveryThreshold === undefined
        ? undefined
        : freeDeliveryThreshold === null
          ? null
          : toDecimal(toCents(freeDeliveryThreshold)),
    customerCancellableStatuses:
      customerCancellableStatuses === undefined
        ? undefined
        : [...new Set(customerCancellableStatuses)],
  };
  const saved = await prisma.$transaction(async (tx) => {
    const before = await tx.storeSetting.findUnique({ where: { id: ID } });
    const row = await tx.storeSetting.upsert({
      where: { id: ID },
      update: data,
      create: { ...data, id: ID, storeName: body.storeName ?? DEFAULT_STORE_NAME },
    });
    const changes = diff(
      (before ?? {}) as Record<string, unknown>,
      body as Record<string, unknown>,
    );
    if (changes) {
      await audit(tx, ctx, {
        action: 'settings.update',
        entityType: 'StoreSetting',
        entityId: ID,
        changes: changes as unknown as Prisma.InputJsonValue,
      });
    }
    return row;
  });
  return toAdminSettings(saved);
}

export async function setLogo(file: Buffer, ctx: RequestContext): Promise<AdminSettingsDto> {
  const before = await load();
  const stored = await saveImage(file, 'branding');
  try {
    await prisma.$transaction(async (tx) => {
      await tx.storeSetting.upsert({
        where: { id: ID },
        update: { logoUrl: stored.url },
        create: { id: ID, storeName: DEFAULT_STORE_NAME, logoUrl: stored.url },
      });
      await audit(tx, ctx, { action: 'settings.logo', entityType: 'StoreSetting', entityId: ID });
    });
  } catch (err) {
    await deleteImage(stored.url);
    throw err;
  }
  await deleteImage(before?.logoUrl);
  return adminSettings();
}

export async function removeLogo(ctx: RequestContext): Promise<AdminSettingsDto> {
  const before = await load();
  if (before?.logoUrl) {
    await prisma.$transaction(async (tx) => {
      await tx.storeSetting.update({ where: { id: ID }, data: { logoUrl: null } });
      await audit(tx, ctx, {
        action: 'settings.logo_remove',
        entityType: 'StoreSetting',
        entityId: ID,
      });
    });
    await deleteImage(before.logoUrl);
  }
  return adminSettings();
}
