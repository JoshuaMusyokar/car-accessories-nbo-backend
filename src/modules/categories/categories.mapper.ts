import type { Category } from '../../generated/prisma/client.ts';
import { imageSet, type StoredImage } from '../../lib/storage.ts';
import type { CategoryIndex } from './categories.tree.ts';

export interface PublicCategoryNode {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  image: StoredImage | null;
  isFeatured: boolean;
  /** Active products in this category and its subcategories. */
  productCount: number;
  children: PublicCategoryNode[];
}

export interface CategoryCrumb {
  id: string;
  name: string;
  slug: string;
}

export interface PublicCategoryDetail extends Omit<PublicCategoryNode, 'children'> {
  metaTitle: string | null;
  metaDescription: string | null;
  /** Root first, this category last. */
  breadcrumb: CategoryCrumb[];
  children: Omit<PublicCategoryNode, 'children'>[];
}

export interface AdminCategoryNode {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  image: StoredImage | null;
  parentId: string | null;
  status: Category['status'];
  isFeatured: boolean;
  sortOrder: number;
  metaTitle: string | null;
  metaDescription: string | null;
  /** Products of any status directly in this category. */
  productCount: number;
  /** Including subcategories. */
  totalProductCount: number;
  createdAt: string;
  updatedAt: string;
  children: AdminCategoryNode[];
}

export const toCrumb = (c: Category): CategoryCrumb => ({ id: c.id, name: c.name, slug: c.slug });

function publicFields(c: Category, counts: Map<string, number>) {
  return {
    id: c.id,
    name: c.name,
    slug: c.slug,
    description: c.description,
    image: imageSet(c.imageUrl),
    isFeatured: c.isFeatured,
    productCount: counts.get(c.id) ?? 0,
  };
}

/** Visible categories only (an inactive category hides its whole subtree). */
export function toPublicTree(
  index: CategoryIndex,
  counts: Map<string, number>,
  parentId: string | null = null,
): PublicCategoryNode[] {
  return index
    .children(parentId)
    .filter((c) => c.status === 'ACTIVE')
    .map((c) => ({ ...publicFields(c, counts), children: toPublicTree(index, counts, c.id) }));
}

export function toPublicDetail(
  c: Category,
  index: CategoryIndex,
  counts: Map<string, number>,
): PublicCategoryDetail {
  return {
    ...publicFields(c, counts),
    metaTitle: c.metaTitle,
    metaDescription: c.metaDescription,
    breadcrumb: index.ancestors(c.id).map(toCrumb),
    children: index
      .children(c.id)
      .filter((child) => child.status === 'ACTIVE')
      .map((child) => publicFields(child, counts)),
  };
}

export function toAdminNode(
  c: Category,
  direct: Map<string, number>,
  total: Map<string, number>,
  children: AdminCategoryNode[] = [],
): AdminCategoryNode {
  return {
    id: c.id,
    name: c.name,
    slug: c.slug,
    description: c.description,
    image: imageSet(c.imageUrl),
    parentId: c.parentId,
    status: c.status,
    isFeatured: c.isFeatured,
    sortOrder: c.sortOrder,
    metaTitle: c.metaTitle,
    metaDescription: c.metaDescription,
    productCount: direct.get(c.id) ?? 0,
    totalProductCount: total.get(c.id) ?? 0,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
    children,
  };
}

export function toAdminTree(
  index: CategoryIndex,
  direct: Map<string, number>,
  total: Map<string, number>,
  parentId: string | null = null,
): AdminCategoryNode[] {
  return index
    .children(parentId)
    .map((c) => toAdminNode(c, direct, total, toAdminTree(index, direct, total, c.id)));
}
