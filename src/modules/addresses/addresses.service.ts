import { ADDRESSES } from '../../config/constants.ts';
import { prisma, type Db, type Tx } from '../../lib/prisma.ts';
import { badRequest, notFound } from '../../utils/api-error.ts';
import { activeZones, findActiveZone, matchZone } from '../delivery/delivery.zones.ts';
import { toAddressDto, type AddressDto } from './addresses.mapper.ts';
import type { CreateAddressBody, UpdateAddressBody } from './addresses.schema.ts';

const include = { deliveryZone: true } as const;
const order = [{ isDefault: 'desc' as const }, { updatedAt: 'desc' as const }];

/** A zone the customer picked must be active; otherwise one is matched from county and town. */
export async function resolveZoneId(
  db: Db,
  picked: string | null | undefined,
  county: string,
  town: string,
): Promise<string | null> {
  if (picked) {
    if (!(await findActiveZone(db, picked))) {
      throw badRequest('Choose a delivery zone from the list', [
        { path: 'deliveryZoneId', message: 'Unknown or inactive zone' },
      ]);
    }
    return picked;
  }
  return matchZone(await activeZones(db), county, town)?.id ?? null;
}

/** One default per customer (a partial unique index enforces it): clear the others first. */
async function clearDefault(tx: Tx, userId: string): Promise<void> {
  await tx.address.updateMany({ where: { userId, isDefault: true }, data: { isDefault: false } });
}

async function lockCustomer(tx: Tx, userId: string): Promise<void> {
  await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
}

export async function listAddresses(userId: string): Promise<AddressDto[]> {
  const rows = await prisma.address.findMany({ where: { userId }, include, orderBy: order });
  return rows.map(toAddressDto);
}

/** The customer's own address (404 for anyone else's). */
export async function ownAddress(db: Db, userId: string, id: string) {
  const a = await db.address.findFirst({ where: { id, userId }, include });
  if (!a) throw notFound('Address');
  return a;
}

export async function getAddress(userId: string, id: string): Promise<AddressDto> {
  return toAddressDto(await ownAddress(prisma, userId, id));
}

/** The first address becomes the default. */
export async function createAddress(userId: string, body: CreateAddressBody): Promise<AddressDto> {
  return prisma.$transaction(async (tx) => {
    // Serialises a customer's address writes so two "first" addresses are not both default.
    await lockCustomer(tx, userId);
    const count = await tx.address.count({ where: { userId } });
    if (count >= ADDRESSES.maxPerCustomer) {
      throw badRequest(`You can save up to ${ADDRESSES.maxPerCustomer} addresses`);
    }
    const { deliveryZoneId, isDefault, ...fields } = body;
    const makeDefault = count === 0 || isDefault === true;
    if (makeDefault) await clearDefault(tx, userId);
    const created = await tx.address.create({
      data: {
        ...fields,
        userId,
        isDefault: makeDefault,
        deliveryZoneId: await resolveZoneId(tx, deliveryZoneId, fields.county, fields.town),
      },
      include,
    });
    return toAddressDto(created);
  });
}

export async function updateAddress(
  userId: string,
  id: string,
  body: UpdateAddressBody,
): Promise<AddressDto> {
  return prisma.$transaction(async (tx) => {
    await lockCustomer(tx, userId);
    const current = await ownAddress(tx, userId, id);
    const { deliveryZoneId, isDefault, ...fields } = body;
    const county = fields.county ?? current.county;
    const town = fields.town ?? current.town;
    // Re-match the zone when the place changes, unless the customer picked one.
    const placeChanged = fields.county !== undefined || fields.town !== undefined;
    const zoneId =
      deliveryZoneId !== undefined || placeChanged
        ? await resolveZoneId(tx, deliveryZoneId, county, town)
        : undefined;
    if (isDefault === true) await clearDefault(tx, userId);
    // The default can be moved to another address, not switched off on its own.
    if (isDefault === false && current.isDefault) {
      throw badRequest('Make another address the default instead', [
        { path: 'isDefault', message: 'One address must be the default' },
      ]);
    }
    const updated = await tx.address.update({
      where: { id },
      data: { ...fields, isDefault, deliveryZoneId: zoneId },
      include,
    });
    return toAddressDto(updated);
  });
}

/** Deleting the default promotes the most recently used address. */
export async function deleteAddress(userId: string, id: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await lockCustomer(tx, userId);
    const current = await ownAddress(tx, userId, id);
    await tx.address.delete({ where: { id } });
    if (current.isDefault) {
      const next = await tx.address.findFirst({
        where: { userId },
        orderBy: { updatedAt: 'desc' },
      });
      if (next) await tx.address.update({ where: { id: next.id }, data: { isDefault: true } });
    }
  });
}
