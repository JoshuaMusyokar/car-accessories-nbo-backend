import { describe, expect, it } from 'vitest';
import { Prisma } from '../generated/prisma/client.ts';
import {
  formatKes,
  fromCents,
  percentOfCents,
  sumCents,
  toCents,
  toDecimal,
  toMoney,
} from './money.ts';

describe('money', () => {
  it('converts to integer cents exactly', () => {
    expect(toCents(4999)).toBe(499900);
    expect(toCents('1299.50')).toBe(129950);
    expect(toCents(new Prisma.Decimal('0.1').add('0.2'))).toBe(30);
    expect(toCents(0.1 + 0.2)).toBe(30);
    expect(toCents('10.005')).toBe(1001);
  });

  it('adds without floating-point drift', () => {
    const lines = [toCents(0.1), toCents(0.2), toCents(1999.99)];
    expect(fromCents(sumCents(lines))).toBe(2000.29);
  });

  it('converts back for DTOs and Prisma writes', () => {
    expect(toMoney(new Prisma.Decimal('4999.00'))).toBe(4999);
    expect(toMoney(null)).toBeNull();
    expect(toDecimal(129950).toString()).toBe('1299.5');
  });

  it('takes percentages to the nearest cent', () => {
    expect(percentOfCents(toCents(6999), 25)).toBe(174975);
    expect(percentOfCents(333, 10)).toBe(33);
  });

  it('formats KSh for messages', () => {
    expect(formatKes(499900)).toBe('KSh 4,999');
    expect(formatKes(129950)).toBe('KSh 1,299.50');
  });

  it('rejects non-numbers', () => {
    expect(() => toCents('abc')).toThrow();
  });
});
