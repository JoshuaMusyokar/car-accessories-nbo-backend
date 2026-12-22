import type { VehicleMake, VehicleModel } from '../../generated/prisma/client.ts';
import { imageSet, type StoredImage } from '../../lib/storage.ts';

export interface PublicMakeDto {
  id: string;
  name: string;
  slug: string;
  logo: StoredImage | null;
  isFeatured: boolean;
  modelCount: number;
}

export interface PublicModelDto {
  id: string;
  name: string;
  slug: string;
}

export interface AdminMakeDto extends PublicMakeDto {
  sortOrder: number;
  /** Products that list this make as a fit. A make in use cannot be deleted. */
  fitmentCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface AdminModelDto extends PublicModelDto {
  makeId: string;
  fitmentCount: number;
  createdAt: string;
  updatedAt: string;
}

type MakeWithCounts = VehicleMake & { _count: { models: number; fitments?: number } };
type ModelWithCounts = VehicleModel & { _count: { fitments: number } };

export function toPublicMake(m: MakeWithCounts): PublicMakeDto {
  return {
    id: m.id,
    name: m.name,
    slug: m.slug,
    logo: imageSet(m.logoUrl),
    isFeatured: m.isFeatured,
    modelCount: m._count.models,
  };
}

export const toPublicModel = (m: VehicleModel): PublicModelDto => ({
  id: m.id,
  name: m.name,
  slug: m.slug,
});

export function toAdminMake(m: MakeWithCounts): AdminMakeDto {
  return {
    ...toPublicMake(m),
    sortOrder: m.sortOrder,
    fitmentCount: m._count.fitments ?? 0,
    createdAt: m.createdAt.toISOString(),
    updatedAt: m.updatedAt.toISOString(),
  };
}

export function toAdminModel(m: ModelWithCounts): AdminModelDto {
  return {
    ...toPublicModel(m),
    makeId: m.makeId,
    fitmentCount: m._count.fitments,
    createdAt: m.createdAt.toISOString(),
    updatedAt: m.updatedAt.toISOString(),
  };
}
