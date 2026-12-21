import type { Db } from '../lib/prisma.ts';
import { BUSINESS_UTC_OFFSET_HOURS, ORDER_NUMBER_PREFIX } from '../config/constants.ts';

/**
 * Atomically increments a named counter and returns the new value. A single
 * INSERT … ON CONFLICT statement, so concurrent checkouts never get the same number.
 */
export async function nextCounterValue(db: Db, key: string): Promise<number> {
  const rows = await db.$queryRaw<{ value: number }[]>`
    INSERT INTO "Counter" ("key", "value") VALUES (${key}, 1)
    ON CONFLICT ("key") DO UPDATE SET "value" = "Counter"."value" + 1
    RETURNING "value"`;
  const value = rows[0]?.value;
  if (value == null) throw new Error(`Counter ${key} did not return a value`);
  return value;
}

/** Formats an order number: CAN-YYMM-NNNNN, the month in Nairobi time (e.g. CAN-2612-00042). */
export function formatOrderNumber(value: number, now = new Date()): string {
  const local = new Date(now.getTime() + BUSINESS_UTC_OFFSET_HOURS * 3_600_000);
  const yy = String(local.getUTCFullYear()).slice(-2);
  const mm = String(local.getUTCMonth() + 1).padStart(2, '0');
  return `${ORDER_NUMBER_PREFIX}-${yy}${mm}-${String(value).padStart(5, '0')}`;
}

export async function nextOrderNumber(db: Db, now = new Date()): Promise<string> {
  return formatOrderNumber(await nextCounterValue(db, 'order'), now);
}
