import { describe, expect, it } from 'vitest';
import { buildMeta, paginationQuery, toSkipTake } from './pagination.ts';
import { ensureUniqueSlug, slugify } from './slug.ts';
import { nullableText, queryBoolean, queryList } from './zod.ts';

describe('pagination', () => {
  it('defaults to page 1 of 24', () => {
    expect(paginationQuery.parse({})).toEqual({ page: 1, limit: 24 });
  });

  it('converts to skip/take and builds meta', () => {
    expect(toSkipTake({ page: 3, limit: 24 })).toEqual({ skip: 48, take: 24 });
    expect(buildMeta({ page: 1, limit: 24 }, 1000)).toEqual({
      page: 1,
      limit: 24,
      total: 1000,
      totalPages: 42,
    });
    expect(buildMeta({ page: 1, limit: 24 }, 0).totalPages).toBe(1);
  });
});

describe('slugs', () => {
  it('lowercases, hyphenates and strips accents and symbols', () => {
    expect(slugify('Premium Seat Covers (Universal Fit)')).toBe(
      'premium-seat-covers-universal-fit',
    );
    expect(slugify('Fast Car Charger — USB-C + USB')).toBe('fast-car-charger-usb-c-usb');
    expect(slugify('Café Floor Mats & Liners')).toBe('cafe-floor-mats-and-liners');
    expect(slugify("Driver's Organizer")).toBe('drivers-organizer');
  });

  it('appends a counter until the slug is free', async () => {
    const taken = new Set(['floor-mats', 'floor-mats-2']);
    expect(await ensureUniqueSlug('Floor Mats', (s) => taken.has(s))).toBe('floor-mats-3');
    expect(await ensureUniqueSlug('!!!', () => false)).toBe('item');
  });
});

describe('zod helpers', () => {
  it('queryBoolean accepts common spellings', () => {
    expect(queryBoolean.parse('true')).toBe(true);
    expect(queryBoolean.parse('1')).toBe(true);
    expect(queryBoolean.parse('no')).toBe(false);
    expect(queryBoolean.safeParse('maybe').success).toBe(false);
  });

  it('queryList splits commas and accepts repeated keys', () => {
    expect(queryList.parse('a, b,,c')).toEqual(['a', 'b', 'c']);
    expect(queryList.parse(['x', ' y '])).toEqual(['x', 'y']);
  });

  it('nullableText turns blanks into null', () => {
    const s = nullableText(5);
    expect(s.parse('  hi ')).toBe('hi');
    expect(s.parse('   ')).toBeNull();
    expect(s.parse(undefined)).toBeNull();
    expect(s.safeParse('too long').success).toBe(false);
  });
});

describe('phone numbers (Kenya default)', async () => {
  const { normalizePhone } = await import('./phone.ts');

  it('accepts Kenyan numbers however they are typed', () => {
    for (const input of [
      '0712345678',
      '0712 345 678',
      '712345678',
      '+254712345678',
      '254 712-345-678',
      '+254 0712 345 678',
      '00254712345678',
    ]) {
      expect(normalizePhone(input), input).toBe('254712345678');
    }
    expect(normalizePhone('0112345678')).toBe('254112345678');
  });

  it('accepts other countries with their code', () => {
    expect(normalizePhone('+256 772 123 456')).toBe('256772123456');
    expect(normalizePhone('+44 7911 123456')).toBe('447911123456');
  });

  it('rejects invalid numbers', () => {
    for (const input of [
      '',
      '12345',
      '0812345678',
      '25471234567',
      'abc0712345678',
      '+254 512 345 678',
    ]) {
      expect(normalizePhone(input), input).toBeNull();
    }
  });
});

describe('duration, cookies and tokens', async () => {
  const { parseDurationMs } = await import('./duration.ts');
  const { parseCookies } = await import('./cookies.ts');
  const { hashToken, randomToken } = await import('./tokens.ts');

  it('parses durations', () => {
    expect(parseDurationMs('15m')).toBe(900_000);
    expect(parseDurationMs('30d')).toBe(2_592_000_000);
    expect(parseDurationMs('60')).toBe(60_000);
    expect(() => parseDurationMs('soon')).toThrow();
  });

  it('parses cookies', () => {
    expect(parseCookies('a=1; can_rt=abc%3D; b')).toEqual({ a: '1', can_rt: 'abc=' });
    expect(parseCookies(undefined)).toEqual({});
  });

  it('makes unique random tokens and stable hashes', () => {
    const a = randomToken();
    expect(a).toMatch(/^[\w-]{43}$/);
    expect(randomToken()).not.toBe(a);
    expect(hashToken(a)).toBe(hashToken(a));
    expect(hashToken(a)).toMatch(/^[0-9a-f]{64}$/);
  });
});
