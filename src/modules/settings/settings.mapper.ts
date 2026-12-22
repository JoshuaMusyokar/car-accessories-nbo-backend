import type { StoreSetting } from '../../generated/prisma/client.ts';
import type { OrderStatus } from '../../generated/prisma/enums.ts';
import { imageSet, type StoredImage } from '../../lib/storage.ts';
import { toMoney } from '../../utils/money.ts';

type Hours = { days: string; hours: string }[];
type Socials = Partial<
  Record<'facebook' | 'instagram' | 'tiktok' | 'youtube' | 'x', string | null>
>;

/** What the storefront shows: contacts, hours, socials, checkout text, trust bar, SEO defaults. */
export interface PublicSettingsDto {
  storeName: string;
  tagline: string | null;
  logo: StoredImage | null;
  phone: string | null;
  altPhone: string | null;
  whatsappNumber: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  mapUrl: string | null;
  openingHours: Hours;
  socialLinks: Socials;
  currency: string;
  paymentInstructions: string | null;
  allowGuestCheckout: boolean;
  pickupEnabled: boolean;
  pickupAddress: string | null;
  freeDeliveryThreshold: number | null;
  highlights: string[];
  metaTitle: string | null;
  metaDescription: string | null;
}

export interface AdminSettingsDto extends PublicSettingsDto {
  orderAlertEmail: string | null;
  defaultLowStockThreshold: number;
  customerCancellableStatuses: OrderStatus[];
  updatedAt: string | null;
}

/** Used until the settings row exists (a fresh database before the seed). */
export const DEFAULT_STORE_NAME = 'Car Accessories NBO';

export function toPublicSettings(s: StoreSetting | null): PublicSettingsDto {
  return {
    storeName: s?.storeName ?? DEFAULT_STORE_NAME,
    tagline: s?.tagline ?? null,
    logo: imageSet(s?.logoUrl),
    phone: s?.phone ?? null,
    altPhone: s?.altPhone ?? null,
    whatsappNumber: s?.whatsappNumber ?? null,
    email: s?.email ?? null,
    address: s?.address ?? null,
    city: s?.city ?? null,
    mapUrl: s?.mapUrl ?? null,
    openingHours: (s?.openingHours as Hours | null) ?? [],
    socialLinks: (s?.socialLinks as Socials | null) ?? {},
    currency: s?.currency ?? 'KES',
    paymentInstructions: s?.paymentInstructions ?? null,
    allowGuestCheckout: s?.allowGuestCheckout ?? true,
    pickupEnabled: s?.pickupEnabled ?? true,
    pickupAddress: s?.pickupAddress ?? null,
    freeDeliveryThreshold: toMoney(s?.freeDeliveryThreshold),
    highlights: s?.highlights ?? [],
    metaTitle: s?.metaTitle ?? null,
    metaDescription: s?.metaDescription ?? null,
  };
}

export function toAdminSettings(s: StoreSetting | null): AdminSettingsDto {
  return {
    ...toPublicSettings(s),
    orderAlertEmail: s?.orderAlertEmail ?? null,
    defaultLowStockThreshold: s?.defaultLowStockThreshold ?? 5,
    customerCancellableStatuses: s?.customerCancellableStatuses ?? ['PENDING', 'CONFIRMED'],
    updatedAt: s?.updatedAt.toISOString() ?? null,
  };
}
