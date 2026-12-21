import type { DeliveryZone } from '../../generated/prisma/client.ts';
import { prisma, type Db } from '../../lib/prisma.ts';
import { toCents, toMoney } from '../../utils/money.ts';

/**
 * Delivery zones as checkout and addresses use them. Zones are managed in the
 * admin (Phase 8); until then they come from the seed or the database.
 */
export interface ZoneDto {
  id: string;
  name: string;
  county: string;
  towns: string[];
  description: string | null;
  fee: number;
  freeDeliveryThreshold: number | null;
  estimatedDaysMin: number;
  estimatedDaysMax: number;
}

export function toZoneDto(z: DeliveryZone): ZoneDto {
  return {
    id: z.id,
    name: z.name,
    county: z.county,
    towns: z.towns,
    description: z.description,
    fee: toMoney(z.fee) ?? 0,
    freeDeliveryThreshold: toMoney(z.freeDeliveryThreshold),
    estimatedDaysMin: z.estimatedDaysMin,
    estimatedDaysMax: z.estimatedDaysMax,
  };
}

export function activeZones(db: Db = prisma): Promise<DeliveryZone[]> {
  return db.deliveryZone.findMany({
    where: { isActive: true },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
  });
}

export function findActiveZone(db: Db, id: string): Promise<DeliveryZone | null> {
  return db.deliveryZone.findFirst({ where: { id, isActive: true } });
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * The zone for an address: one whose towns list the town (same county
 * preferred), else a county-wide zone (no towns listed) for that county.
 * Case and spacing are ignored. Null when nothing matches.
 */
export function matchZone(
  zones: DeliveryZone[],
  county: string,
  town: string,
): DeliveryZone | null {
  const c = norm(county);
  const t = norm(town);
  const byTown = zones.filter((z) => z.towns.some((x) => norm(x) === t));
  return (
    byTown.find((z) => norm(z.county) === c) ??
    byTown[0] ??
    zones.find((z) => norm(z.county) === c && z.towns.length === 0) ??
    null
  );
}

/**
 * Delivery fee in cents for an order total (after discount). Free when the
 * zone's threshold is reached, else the store-wide threshold.
 */
export function zoneFeeCents(
  zone: DeliveryZone,
  orderTotalCents: number,
  storeThresholdCents: number | null,
): number {
  const threshold =
    zone.freeDeliveryThreshold != null ? toCents(zone.freeDeliveryThreshold) : storeThresholdCents;
  if (threshold != null && orderTotalCents >= threshold) return 0;
  return toCents(zone.fee);
}
