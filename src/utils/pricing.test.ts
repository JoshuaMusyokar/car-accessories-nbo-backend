import { describe, expect, it } from 'vitest';
import {
  discountPercent,
  effectivePriceCents,
  isDiscountActive,
  stockStatus,
  toPricingDto,
} from './pricing.ts';

const now = new Date('2026-12-21T12:00:00Z');
const hour = 3_600_000;
const base = { price: 6999, discountPrice: 4999, discountStartsAt: null, discountEndsAt: null };

describe('pricing', () => {
  it('has no sale without a discount price', () => {
    const p = { ...base, discountPrice: null };
    expect(isDiscountActive(p, now)).toBe(false);
    expect(toPricingDto(p, now)).toEqual({
      price: 6999,
      originalPrice: null,
      onSale: false,
      discountPercent: null,
      saleEndsAt: null,
    });
  });

  it('applies an open-ended discount', () => {
    expect(toPricingDto(base, now)).toEqual({
      price: 4999,
      originalPrice: 6999,
      onSale: true,
      discountPercent: 28,
      saleEndsAt: null,
    });
    expect(effectivePriceCents(base, now)).toBe(499_900);
  });

  it('respects the sale window', () => {
    const future = { ...base, discountStartsAt: new Date(now.getTime() + hour) };
    const expired = { ...base, discountEndsAt: new Date(now.getTime() - hour) };
    const endsAtNow = { ...base, discountEndsAt: now };
    const running = {
      ...base,
      discountStartsAt: new Date(now.getTime() - hour),
      discountEndsAt: new Date(now.getTime() + hour),
    };
    expect(isDiscountActive(future, now)).toBe(false);
    expect(isDiscountActive(expired, now)).toBe(false);
    expect(isDiscountActive(endsAtNow, now)).toBe(false);
    expect(effectivePriceCents(expired, now)).toBe(699_900);
    expect(toPricingDto(running, now).saleEndsAt).toBe(running.discountEndsAt.toISOString());
  });

  it('never treats a discount at or above the price as a sale', () => {
    expect(isDiscountActive({ ...base, discountPrice: 6999 }, now)).toBe(false);
    expect(isDiscountActive({ ...base, discountPrice: 8000 }, now)).toBe(false);
  });

  it('rounds the percentage down and works in cents', () => {
    expect(discountPercent(100_000, 70_100)).toBe(29); // 29.9% → 29
    expect(discountPercent(100_000, 100_000)).toBe(0);
    expect(toPricingDto({ ...base, price: '19.99', discountPrice: '9.99' }, now).price).toBe(9.99);
  });

  it('derives stock status from the threshold', () => {
    expect(stockStatus(0, 5)).toBe('OUT_OF_STOCK');
    expect(stockStatus(5, 5)).toBe('LOW_STOCK');
    expect(stockStatus(6, 5)).toBe('IN_STOCK');
    expect(stockStatus(1, 0)).toBe('IN_STOCK');
  });
});
