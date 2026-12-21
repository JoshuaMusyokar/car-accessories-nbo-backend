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
