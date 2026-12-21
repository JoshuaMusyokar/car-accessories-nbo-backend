import { Prisma } from '../generated/prisma/client.ts';

/**
 * Money is KES with 2 decimals, stored as Decimal(12,2). All arithmetic is done
 * in integer cents so totals never drift (0.1 + 0.2 problems), then converted
 * back at the edges: `toCents` on the way in, `fromCents`/`toDecimal` on the way out.
 */
export type MoneyInput = Prisma.Decimal | number | string;

/** Exact conversion to integer cents (rounds half away from zero at the third decimal). */
export function toCents(value: MoneyInput): number {
  const cents = new Prisma.Decimal(value).mul(100).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP);
  if (!cents.isFinite()) throw new RangeError(`Invalid money value: ${String(value)}`);
  return cents.toNumber();
}

/** Cents to a KES number for JSON responses (e.g. 499900 → 4999). */
export function fromCents(cents: number): number {
  return cents / 100;
}

/** Cents to a Decimal for Prisma writes. */
export function toDecimal(cents: number): Prisma.Decimal {
  return new Prisma.Decimal(cents).div(100);
}

/** Decimal column to a KES number for DTOs; null stays null. */
export function toMoney(value: Prisma.Decimal | null | undefined): number | null {
  return value == null ? null : fromCents(toCents(value));
}

/** `percent` of an amount in cents, rounded to the nearest cent. */
export function percentOfCents(cents: number, percent: number): number {
  return Math.round((cents * percent) / 100);
}

export function sumCents(values: readonly number[]): number {
  return values.reduce((total, v) => total + v, 0);
}

/** Display format used in emails and notifications: "KSh 4,999" or "KSh 4,999.50". */
export function formatKes(cents: number): string {
  const amount = fromCents(cents);
  const hasCents = cents % 100 !== 0;
  return `KSh ${amount.toLocaleString('en-KE', {
    minimumFractionDigits: hasCents ? 2 : 0,
    maximumFractionDigits: 2,
  })}`;
}
