import type { Prisma } from '../../generated/prisma/client.ts';
import { publicUrl } from '../../lib/storage.ts';
import { toMoney } from '../../utils/money.ts';
import {
  stockStatus,
  toPricingDto,
  type PricingDto,
  type StockStatus,
} from '../../utils/pricing.ts';
import type { CategoryCrumb } from '../categories/categories.mapper.ts';

// ─── Prisma shapes ───────────────────────────────────────────────────────────

const primaryImage = {
  orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }],
  take: 1,
} satisfies Prisma.Product$imagesArgs;

export const cardInclude = {
  brand: { select: { name: true, slug: true } },
  images: primaryImage,
} satisfies Prisma.ProductInclude;

export const detailInclude = {
  brand: { select: { name: true, slug: true } },
  images: { orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }] },
  fitments: {
    include: {
      make: { select: { id: true, name: true, slug: true } },
      model: { select: { id: true, name: true, slug: true } },
    },
    orderBy: [{ make: { name: 'asc' } }, { yearFrom: 'asc' }],
  },
} satisfies Prisma.ProductInclude;

export const adminListInclude = {
  brand: { select: { id: true, name: true } },
  category: { select: { id: true, name: true } },
  images: primaryImage,
} satisfies Prisma.ProductInclude;

type CardRow = Prisma.ProductGetPayload<{ include: typeof cardInclude }>;
type DetailRow = Prisma.ProductGetPayload<{ include: typeof detailInclude }>;
type AdminListRow = Prisma.ProductGetPayload<{ include: typeof adminListInclude }>;
type ImageRow = DetailRow['images'][number];

// ─── DTOs ────────────────────────────────────────────────────────────────────

export interface ImageDto {
  url: string;
  mediumUrl: string;
  thumbUrl: string;
  alt: string | null;
}

export interface AdminImageDto extends ImageDto {
  id: string;
  isPrimary: boolean;
  sortOrder: number;
}

export interface Spec {
  label: string;
  value: string;
}

/** What a product card shows, nothing more: list payloads stay small on phones. */
export interface ProductCardDto extends PricingDto {
  id: string;
  name: string;
  slug: string;
  brand: { name: string; slug: string } | null;
  image: ImageDto | null;
  stockStatus: StockStatus;
  ratingAverage: number;
  ratingCount: number;
  badge: string | null;
  isUniversal: boolean;
}

export interface FitmentDto {
  make: { name: string; slug: string };
  /** Null: every model of the make. */
  model: { name: string; slug: string } | null;
  yearFrom: number | null;
  yearTo: number | null;
  notes: string | null;
}

export interface ProductDetailDto extends Omit<ProductCardDto, 'image'> {
  sku: string;
  shortDescription: string | null;
  description: string | null;
  images: ImageDto[];
  /** Root category first. */
  category: CategoryCrumb[];
  /** "Only 3 left": set when stock is low, otherwise null. */
  lowStockQuantity: number | null;
  specs: Spec[];
  fitments: FitmentDto[];
  weightGrams: number | null;
  metaTitle: string | null;
  metaDescription: string | null;
}

export interface AdminProductRowDto extends PricingDto {
  id: string;
  name: string;
  sku: string;
  slug: string;
  image: ImageDto | null;
  category: { id: string; name: string };
  brand: { id: string; name: string } | null;
  regularPrice: number;
  discountPrice: number | null;
  costPrice: number | null;
  stockQuantity: number;
  /** The product's own threshold, or the store default. */
  lowStockThreshold: number;
  stockStatus: StockStatus;
  status: AdminListRow['status'];
  isFeatured: boolean;
  isBestSeller: boolean;
  badge: string | null;
  soldCount: number;
  viewCount: number;
  ratingAverage: number;
  ratingCount: number;
  updatedAt: string;
}

export interface AdminFitmentDto {
  id: string;
  make: { id: string; name: string; slug: string };
  model: { id: string; name: string; slug: string } | null;
  yearFrom: number | null;
  yearTo: number | null;
  notes: string | null;
}

export interface AdminProductDto extends Omit<AdminProductRowDto, 'image' | 'category' | 'brand'> {
  shortDescription: string | null;
  description: string | null;
  discountStartsAt: string | null;
  discountEndsAt: string | null;
  categoryId: string;
  /** Root category first. */
  category: CategoryCrumb[];
  brandId: string | null;
  brand: { name: string; slug: string } | null;
  /** Null: the store default applies (see lowStockThreshold). */
  ownLowStockThreshold: number | null;
  isUniversal: boolean;
  images: AdminImageDto[];
  fitments: AdminFitmentDto[];
  specs: Spec[];
  weightGrams: number | null;
  metaTitle: string | null;
  metaDescription: string | null;
  publishedAt: string | null;
  createdAt: string;
}

// ─── Mapping ─────────────────────────────────────────────────────────────────

export interface MapContext {
  now: Date;
  lowStockDefault: number;
}

export function toImageDto(i: ImageRow): ImageDto {
  return {
    url: publicUrl(i.url),
    mediumUrl: publicUrl(i.mediumUrl),
    thumbUrl: publicUrl(i.thumbUrl),
    alt: i.alt,
  };
}

export function toAdminImageDto(i: ImageRow): AdminImageDto {
  return { id: i.id, ...toImageDto(i), isPrimary: i.isPrimary, sortOrder: i.sortOrder };
}

/** Specs are stored as [{ label, value }]; anything else in the column is ignored. */
export function readSpecs(value: Prisma.JsonValue | null): Spec[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((s) =>
    s && typeof s === 'object' && !Array.isArray(s) && typeof s.label === 'string'
      ? [{ label: s.label, value: String(s.value ?? '') }]
      : [],
  );
}

const threshold = (p: { lowStockThreshold: number | null }, ctx: MapContext) =>
  p.lowStockThreshold ?? ctx.lowStockDefault;

const ratingAverage = (p: { ratingAverage: Prisma.Decimal }) => toMoney(p.ratingAverage) ?? 0;

export function toCardDto(p: CardRow, ctx: MapContext): ProductCardDto {
  const image = p.images[0];
  return {
    id: p.id,
    name: p.name,
    slug: p.slug,
    brand: p.brand,
    image: image ? toImageDto(image) : null,
    ...toPricingDto(p, ctx.now),
    stockStatus: stockStatus(p.stockQuantity, threshold(p, ctx)),
    ratingAverage: ratingAverage(p),
    ratingCount: p.ratingCount,
    badge: p.badge,
    isUniversal: p.isUniversal,
  };
}

export function toDetailDto(
  p: DetailRow,
  category: CategoryCrumb[],
  ctx: MapContext,
): ProductDetailDto {
  const status = stockStatus(p.stockQuantity, threshold(p, ctx));
  const { image: _image, ...card } = toCardDto({ ...p, images: p.images.slice(0, 1) }, ctx);
  return {
    ...card,
    sku: p.sku,
    shortDescription: p.shortDescription,
    description: p.description,
    images: p.images.map(toImageDto),
    category,
    lowStockQuantity: status === 'LOW_STOCK' ? p.stockQuantity : null,
    specs: readSpecs(p.specs),
    fitments: p.fitments.map((f) => ({
      make: { name: f.make.name, slug: f.make.slug },
      model: f.model ? { name: f.model.name, slug: f.model.slug } : null,
      yearFrom: f.yearFrom,
      yearTo: f.yearTo,
      notes: f.notes,
    })),
    weightGrams: p.weightGrams,
    metaTitle: p.metaTitle,
    metaDescription: p.metaDescription,
  };
}

function adminCommon(
  p: Omit<AdminListRow, 'brand' | 'category' | 'images'>,
  ctx: MapContext,
): Omit<AdminProductRowDto, 'image' | 'category' | 'brand'> {
  return {
    id: p.id,
    name: p.name,
    sku: p.sku,
    slug: p.slug,
    ...toPricingDto(p, ctx.now),
    regularPrice: toMoney(p.price)!,
    discountPrice: toMoney(p.discountPrice),
    costPrice: toMoney(p.costPrice),
    stockQuantity: p.stockQuantity,
    lowStockThreshold: threshold(p, ctx),
    stockStatus: stockStatus(p.stockQuantity, threshold(p, ctx)),
    status: p.status,
    isFeatured: p.isFeatured,
    isBestSeller: p.isBestSeller,
    badge: p.badge,
    soldCount: p.soldCount,
    viewCount: p.viewCount,
    ratingAverage: ratingAverage(p),
    ratingCount: p.ratingCount,
    updatedAt: p.updatedAt.toISOString(),
  };
}

export function toAdminRowDto(p: AdminListRow, ctx: MapContext): AdminProductRowDto {
  const image = p.images[0];
  return {
    ...adminCommon(p, ctx),
    image: image ? toImageDto(image) : null,
    category: p.category,
    brand: p.brand,
  };
}

export function toAdminDto(
  p: DetailRow,
  category: CategoryCrumb[],
  ctx: MapContext,
): AdminProductDto {
  return {
    ...adminCommon(p, ctx),
    shortDescription: p.shortDescription,
    description: p.description,
    discountStartsAt: p.discountStartsAt?.toISOString() ?? null,
    discountEndsAt: p.discountEndsAt?.toISOString() ?? null,
    categoryId: p.categoryId,
    category,
    brandId: p.brandId,
    brand: p.brand,
    ownLowStockThreshold: p.lowStockThreshold,
    isUniversal: p.isUniversal,
    images: p.images.map(toAdminImageDto),
    fitments: p.fitments.map((f) => ({
      id: f.id,
      make: f.make,
      model: f.model,
      yearFrom: f.yearFrom,
      yearTo: f.yearTo,
      notes: f.notes,
    })),
    specs: readSpecs(p.specs),
    weightGrams: p.weightGrams,
    metaTitle: p.metaTitle,
    metaDescription: p.metaDescription,
    publishedAt: p.publishedAt?.toISOString() ?? null,
    createdAt: p.createdAt.toISOString(),
  };
}
