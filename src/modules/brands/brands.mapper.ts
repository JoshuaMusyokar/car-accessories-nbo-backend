import type { Brand } from '../../generated/prisma/client.ts';
import { imageSet, type StoredImage } from '../../lib/storage.ts';

export interface PublicBrandDto {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  logo: StoredImage | null;
  isFeatured: boolean;
  /** Active products of this brand. */
  productCount: number;
}

export interface AdminBrandDto extends PublicBrandDto {
  status: Brand['status'];
  createdAt: string;
  updatedAt: string;
}

export function toPublicBrand(b: Brand, productCount: number): PublicBrandDto {
  return {
    id: b.id,
    name: b.name,
    slug: b.slug,
    description: b.description,
    logo: imageSet(b.logoUrl),
    isFeatured: b.isFeatured,
    productCount,
  };
}

/** For admin, `productCount` counts products of any status. */
export function toAdminBrand(b: Brand, productCount: number): AdminBrandDto {
  return {
    ...toPublicBrand(b, productCount),
    status: b.status,
    createdAt: b.createdAt.toISOString(),
    updatedAt: b.updatedAt.toISOString(),
  };
}
