import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.ts';
import { formatOrderNumber, nextOrderNumber } from '../src/utils/sequence.ts';
import { resetDb } from './helpers/db.ts';

beforeEach(resetDb);

describe('order numbers', () => {
  it('formats CAN-YYMM-NNNNN using the Nairobi month', () => {
    expect(formatOrderNumber(42, new Date('2026-12-21T10:00:00Z'))).toBe('CAN-2612-00042');
    // 22:00 UTC on 31 Dec is already 1 Jan in Nairobi (UTC+3).
    expect(formatOrderNumber(7, new Date('2026-12-31T22:00:00Z'))).toBe('CAN-2701-00007');
  });

  it('never hands out the same number twice, even under concurrency', async () => {
    const numbers = await Promise.all(Array.from({ length: 25 }, () => nextOrderNumber(prisma)));
    expect(new Set(numbers).size).toBe(25);
    const values = numbers.map((n) => Number(n.split('-')[2])).sort((a, b) => a - b);
    expect(values).toEqual(Array.from({ length: 25 }, (_, i) => i + 1));
  });

  it('works inside a transaction that rolls back (the number is not reused)', async () => {
    await expect(
      prisma.$transaction(async (tx) => {
        await nextOrderNumber(tx);
        throw new Error('checkout failed');
      }),
    ).rejects.toThrow('checkout failed');
    // Rolled back with the transaction, so the next order gets 1 again: no gap.
    expect(await nextOrderNumber(prisma)).toMatch(/-00001$/);
  });
});
