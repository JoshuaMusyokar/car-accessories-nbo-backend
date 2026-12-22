import { z } from 'zod';
import { isoDateTime, nullableText } from '../../utils/zod.ts';
import { entityId } from '../categories/categories.schema.ts';

export const bannerPlacement = z.enum(['HERO', 'PROMO']);

/** A storefront path ("/products?onSale=true") or an https link. */
const ctaLink = z
  .string()
  .trim()
  .max(300)
  .refine(
    (v) => /^\/(?!\/)/.test(v) || /^https:\/\//.test(v),
    'Use a path such as /products or an https:// link',
  )
  .nullable()
  .optional();

const fields = {
  title: z.string().trim().min(2).max(100),
  subtitle: nullableText(200).optional(),
  /** Small line above the title, e.g. "New arrivals". */
  kicker: nullableText(40).optional(),
  ctaLabel: nullableText(30).optional(),
  ctaLink,
  placement: bannerPlacement.optional(),
  isActive: z.boolean().optional(),
  /** Optional window: shown only between these times. */
  startsAt: isoDateTime.nullable().optional(),
  endsAt: isoDateTime.nullable().optional(),
};

type Window = { startsAt?: Date | null; endsAt?: Date | null };
const windowOk = (b: Window) => !b.startsAt || !b.endsAt || b.startsAt < b.endsAt;
const windowIssue = { message: 'Must be after the start', path: ['endsAt'] };

export const createBannerBody = z.object(fields).strict().refine(windowOk, windowIssue);
export const updateBannerBody = z
  .object(fields)
  .partial()
  .strict()
  .refine((b) => Object.values(b).some((v) => v !== undefined), 'Nothing to update')
  .refine(windowOk, windowIssue);

export const listBannersQuery = z.object({ placement: bannerPlacement.optional() });

export const reorderBannersBody = z
  .object({ placement: bannerPlacement, ids: z.array(entityId).min(1).max(100) })
  .strict();

/** `desktop` (wide) or `mobile` (portrait, optional; phones fall back to the desktop image). */
export const imageVariantQuery = z.object({
  variant: z.enum(['desktop', 'mobile']).default('desktop'),
});

export type CreateBannerBody = z.infer<typeof createBannerBody>;
export type UpdateBannerBody = z.infer<typeof updateBannerBody>;
export type ListBannersQuery = z.infer<typeof listBannersQuery>;
export type ReorderBannersBody = z.infer<typeof reorderBannersBody>;
export type ImageVariantQuery = z.infer<typeof imageVariantQuery>;
