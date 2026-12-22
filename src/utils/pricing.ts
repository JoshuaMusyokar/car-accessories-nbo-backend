import { Prisma } from '../generated/prisma/client.ts';
import { fromCents, toCents, type MoneyInput } from './money.ts';

/**
 * The one definition of "what does this product cost right now", used by
 * product responses, the price filter/sort SQL, and later by cart and checkout.
 */
export interface PriceFields {
  price: MoneyInput;
  discountPrice: MoneyInput | null;
  discountStartsAt: Date | null;
  discountEndsAt: Date | null;
}

export interface PricingDto {
  /** What the customer pays now (KES). */
  price: number;
  /** The regular price, shown struck through; null when not on sale. */
  originalPrice: number | null;
  onSale: boolean;
  /** Whole percent off, for the "-29%" badge; null when not on sale. */
  discountPercent: number | null;
  /** When a time-limited sale ends; null when it has no end or is not on sale. */
  saleEndsAt: string | null;
}

export function isDiscountActive(p: PriceFields, now: Date = new Date()): boolean {
  if (p.discountPrice == null) return false;
  if (p.discountStartsAt && p.discountStartsAt > now) return false;
  if (p.discountEndsAt && p.discountEndsAt <= now) return false;
  // The database enforces discountPrice < price; checked again so a bad row never raises a price.
  return toCents(p.discountPrice) < toCents(p.price);
}

/** The price charged now, in cents. */
export function effectivePriceCents(p: PriceFields, now: Date = new Date()): number {
  return isDiscountActive(p, now) ? toCents(p.discountPrice!) : toCents(p.price);
}

export function discountPercent(regularCents: number, saleCents: number): number {
  if (regularCents <= 0 || saleCents >= regularCents) return 0;
  // Floor, so "-30%" is never shown for a 29.6% discount.
  return Math.floor(((regularCents - saleCents) * 100) / regularCents);
}

export function toPricingDto(p: PriceFields, now: Date = new Date()): PricingDto {
  const regular = toCents(p.price);
  if (!isDiscountActive(p, now)) {
    return {
      price: fromCents(regular),
      originalPrice: null,
      onSale: false,
      discountPercent: null,
      saleEndsAt: null,
    };
  }
  const sale = toCents(p.discountPrice!);
  return {
    price: fromCents(sale),
    originalPrice: fromCents(regular),
    onSale: true,
    discountPercent: discountPercent(regular, sale),
    saleEndsAt: p.discountEndsAt?.toISOString() ?? null,
  };
}

/** SQL for the same rule, for filtering and sorting by the price customers actually pay. */
export function effectivePriceSql(now: Date, alias = 'p'): Prisma.Sql {
  const a = Prisma.raw(`"${alias}"`);
  return Prisma.sql`(CASE WHEN ${a}."discountPrice" IS NOT NULL
    AND ${a}."discountPrice" < ${a}."price"
    AND (${a}."discountStartsAt" IS NULL OR ${a}."discountStartsAt" <= ${now})
    AND (${a}."discountEndsAt" IS NULL OR ${a}."discountEndsAt" > ${now})
    THEN ${a}."discountPrice" ELSE ${a}."price" END)`;
}

export function discountActiveSql(now: Date, alias = 'p'): Prisma.Sql {
  return Prisma.sql`(${effectivePriceSql(now, alias)} < ${Prisma.raw(`"${alias}"`)}."price")`;
}

export type StockStatus = 'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK';

/** Low stock when at or below the product's threshold (or the store default). */
export function stockStatus(quantity: number, threshold: number): StockStatus {
  if (quantity <= 0) return 'OUT_OF_STOCK';
  return quantity <= threshold ? 'LOW_STOCK' : 'IN_STOCK';
}
