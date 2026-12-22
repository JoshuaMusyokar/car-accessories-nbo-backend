import { prisma } from '../../lib/prisma.ts';
import type { PublicBannerDto } from '../banners/banners.mapper.ts';
import { liveBanners } from '../banners/banners.service.ts';
import type { PublicBrandDto } from '../brands/brands.mapper.ts';
import * as brands from '../brands/brands.service.ts';
import type { PublicCategoryNode } from '../categories/categories.mapper.ts';
import { publicTree } from '../categories/categories.service.ts';
import type { ProductCardDto } from '../products/products.mapper.ts';
import { publicList } from '../products/products.service.ts';

/** Products per home rail: two rows on a phone, one on a desktop. */
export const HOME_RAIL_SIZE = 8;

export interface HomeDto {
  hero: PublicBannerDto[];
  promos: PublicBannerDto[];
  featuredCategories: Omit<PublicCategoryNode, 'children'>[];
  featuredProducts: ProductCardDto[];
  bestSellers: ProductCardDto[];
  newArrivals: ProductCardDto[];
  onSale: ProductCardDto[];
  featuredBrands: PublicBrandDto[];
  /** Trust-bar items from settings. */
  highlights: string[];
}

function flatten(nodes: PublicCategoryNode[]): PublicCategoryNode[] {
  return nodes.flatMap((n) => [n, ...flatten(n.children)]);
}

const rail = (filters: Parameters<typeof publicList>[0]) =>
  publicList(filters).then((page) => page.items);
const base = { page: 1, limit: HOME_RAIL_SIZE, inStock: true } as const;

/**
 * Everything the home page needs in one request (one round trip on a slow
 * phone connection), cached briefly like other catalogue reads. Rails only
 * show products in stock; empty rails come back as empty lists.
 */
export async function home(): Promise<HomeDto> {
  const [
    hero,
    promos,
    tree,
    featuredProducts,
    bestSellers,
    newArrivals,
    onSale,
    featuredBrands,
    settings,
  ] = await Promise.all([
    liveBanners('HERO'),
    liveBanners('PROMO'),
    publicTree(),
    rail({ ...base, featured: true, sort: 'newest' }),
    rail({ ...base, bestSeller: true, sort: 'popular' }),
    rail({ ...base, sort: 'newest' }),
    rail({ ...base, onSale: true, sort: 'newest' }),
    brands.publicList({ featured: true }),
    prisma.storeSetting.findUnique({ where: { id: 'default' }, select: { highlights: true } }),
  ]);
  return {
    hero,
    promos,
    featuredCategories: flatten(tree)
      .filter((c) => c.isFeatured && c.productCount > 0)
      .map(({ children: _children, ...c }) => c),
    featuredProducts,
    bestSellers,
    newArrivals,
    onSale,
    featuredBrands: featuredBrands.filter((b) => b.productCount > 0),
    highlights: settings?.highlights ?? [],
  };
}
