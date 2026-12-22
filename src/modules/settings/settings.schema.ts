import { z } from 'zod';
import { moneyField, nullableText } from '../../utils/zod.ts';
import { email, phone } from '../auth/auth.schema.ts';

const url = z.url({ protocol: /^https?$/ }).max(300);
const nullableUrl = url.nullable().optional();
const nullablePhone = phone.nullable().optional();

export const openingHours = z
  .array(
    z
      .object({
        /** e.g. "Mon–Fri". */
        days: z.string().trim().min(2).max(40),
        /** e.g. "8:00–18:00" or "Closed". */
        hours: z.string().trim().min(2).max(40),
      })
      .strict(),
  )
  .max(10);

export const socialLinks = z
  .object({
    facebook: nullableUrl,
    instagram: nullableUrl,
    tiktok: nullableUrl,
    youtube: nullableUrl,
    x: nullableUrl,
  })
  .strict();

/** Statuses early enough for a customer to cancel online (never once shipped). */
const cancellable = z.enum(['PENDING', 'CONFIRMED', 'PROCESSING']);

export const updateSettingsBody = z
  .object({
    storeName: z.string().trim().min(2).max(80),
    tagline: nullableText(120),
    phone: nullablePhone,
    altPhone: nullablePhone,
    /** Used for wa.me links: international digits. */
    whatsappNumber: nullablePhone,
    email: email.nullable(),
    /** Where new-order emails go (falls back to `email`). */
    orderAlertEmail: email.nullable(),
    address: nullableText(200),
    city: nullableText(80),
    mapUrl: url.nullable(),
    openingHours: openingHours.nullable(),
    socialLinks: socialLinks.nullable(),
    /** Shown at checkout and in order emails. Display text only: there is no online payment. */
    paymentInstructions: nullableText(1000),
    allowGuestCheckout: z.boolean(),
    pickupEnabled: z.boolean(),
    pickupAddress: nullableText(200),
    /** Store-wide free delivery from this total (zones can set their own). */
    freeDeliveryThreshold: moneyField.nullable(),
    defaultLowStockThreshold: z.number().int().min(0).max(10_000),
    customerCancellableStatuses: z.array(cancellable).max(3),
    /** Trust-bar items, e.g. "Genuine products". */
    highlights: z.array(z.string().trim().min(2).max(60)).max(6),
    metaTitle: nullableText(70),
    metaDescription: nullableText(170),
  })
  .partial()
  .strict()
  .refine((b) => Object.values(b).some((v) => v !== undefined), 'Nothing to update');

export type UpdateSettingsBody = z.infer<typeof updateSettingsBody>;
