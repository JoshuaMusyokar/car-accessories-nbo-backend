import type { Banner } from '../../generated/prisma/client.ts';
import { imageSet, type StoredImage } from '../../lib/storage.ts';

export interface PublicBannerDto {
  id: string;
  title: string;
  subtitle: string | null;
  kicker: string | null;
  ctaLabel: string | null;
  ctaLink: string | null;
  /** Wide image at 1600/800/400 px for srcset. */
  image: StoredImage | null;
  /** Portrait image for phones; falls back to `image` when not uploaded. */
  mobileImage: StoredImage | null;
}

export interface AdminBannerDto extends PublicBannerDto {
  placement: Banner['placement'];
  isActive: boolean;
  sortOrder: number;
  startsAt: string | null;
  endsAt: string | null;
  /** Active and inside its window right now. */
  isLive: boolean;
  updatedAt: string;
}

export function isLive(b: Banner, now = new Date()): boolean {
  return b.isActive && (!b.startsAt || b.startsAt <= now) && (!b.endsAt || b.endsAt > now);
}

export function toPublicBanner(b: Banner): PublicBannerDto {
  const image = imageSet(b.imageUrl);
  return {
    id: b.id,
    title: b.title,
    subtitle: b.subtitle,
    kicker: b.kicker,
    ctaLabel: b.ctaLabel,
    ctaLink: b.ctaLink,
    image,
    mobileImage: imageSet(b.mobileImageUrl) ?? image,
  };
}

export function toAdminBanner(b: Banner): AdminBannerDto {
  return {
    ...toPublicBanner(b),
    mobileImage: imageSet(b.mobileImageUrl),
    placement: b.placement,
    isActive: b.isActive,
    sortOrder: b.sortOrder,
    startsAt: b.startsAt?.toISOString() ?? null,
    endsAt: b.endsAt?.toISOString() ?? null,
    isLive: isLive(b),
    updatedAt: b.updatedAt.toISOString(),
  };
}
