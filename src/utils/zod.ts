import { z } from 'zod';

/** Query-string boolean: accepts true/false/1/0/yes/no. */
export const queryBoolean = z
  .enum(['true', 'false', '1', '0', 'yes', 'no'])
  .transform((v) => v === 'true' || v === '1' || v === 'yes');

/** Comma-separated query value ("a,b,c") or repeated keys (?x=a&x=b) as a trimmed list. */
export const queryList = z
  .union([z.string(), z.array(z.string())])
  .transform((v) => (Array.isArray(v) ? v : v.split(',')).map((s) => s.trim()).filter(Boolean));

export const idParam = z.object({ id: z.string().min(1).max(64) });
export const slugParam = z.object({ slug: z.string().min(1).max(200) });

/** Trimmed string; empty strings become null (for optional, clearable text fields). */
export const nullableText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v == null || v === '' ? null : v));

/** KES amount with at most 2 decimals (sent as a JSON number, e.g. 4999 or 4999.5). */
export const moneyField = z
  .number()
  .nonnegative()
  .max(99_999_999)
  .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, 'At most 2 decimal places');

/** ISO 8601 date-time with a timezone (e.g. 2026-12-24T00:00:00+03:00), as a Date. */
export const isoDateTime = z.iso.datetime({ offset: true }).transform((v) => new Date(v));
