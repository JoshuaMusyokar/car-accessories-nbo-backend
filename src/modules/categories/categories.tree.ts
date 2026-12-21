import type { Category } from '../../generated/prisma/client.ts';
import { prisma, type Db } from '../../lib/prisma.ts';

const byOrder = (a: Category, b: Category) =>
  a.sortOrder - b.sortOrder || a.name.localeCompare(b.name);

/**
 * The whole category tree in memory. A shop has tens of categories, not
 * thousands, so one query plus in-memory walking beats recursive SQL and keeps
 * the rules ("visible means active with active ancestors") in one place.
 */
export class CategoryIndex {
  readonly byId = new Map<string, Category>();
  readonly bySlug = new Map<string, Category>();
  private readonly childMap = new Map<string | null, Category[]>();

  constructor(categories: Category[]) {
    for (const c of categories) {
      this.byId.set(c.id, c);
      this.bySlug.set(c.slug, c);
      const siblings = this.childMap.get(c.parentId) ?? [];
      siblings.push(c);
      this.childMap.set(c.parentId, siblings);
    }
    for (const list of this.childMap.values()) list.sort(byOrder);
  }

  children(parentId: string | null): Category[] {
    return this.childMap.get(parentId) ?? [];
  }

  /** Root first, the category itself last. */
  ancestors(id: string): Category[] {
    const chain: Category[] = [];
    let current = this.byId.get(id);
    while (current && chain.length < 20) {
      chain.unshift(current);
      current = current.parentId ? this.byId.get(current.parentId) : undefined;
    }
    return chain;
  }

  /** 1 for a top-level category. */
  depth(id: string): number {
    return this.ancestors(id).length;
  }

  /** Levels below this category (0 for a leaf). */
  height(id: string): number {
    const kids = this.children(id);
    return kids.length ? 1 + Math.max(...kids.map((k) => this.height(k.id))) : 0;
  }

  /** The category and everything under it. */
  descendantIds(id: string): string[] {
    const out = [id];
    for (const child of this.children(id)) out.push(...this.descendantIds(child.id));
    return out;
  }

  /** Shown on the storefront: active, and every ancestor active too. */
  isVisible(id: string): boolean {
    const chain = this.ancestors(id);
    return chain.length > 0 && chain.every((c) => c.status === 'ACTIVE');
  }

  visibleIds(): string[] {
    return [...this.byId.keys()].filter((id) => this.isVisible(id));
  }
}

export async function loadCategoryIndex(db: Db = prisma): Promise<CategoryIndex> {
  return new CategoryIndex(await db.category.findMany());
}

/** Product counts per category, rolled up so a parent includes its subcategories. */
export function rollUpCounts(
  index: CategoryIndex,
  direct: Map<string, number>,
): Map<string, number> {
  const total = new Map<string, number>();
  const visit = (id: string): number => {
    const sum =
      (direct.get(id) ?? 0) + index.children(id).reduce((acc, child) => acc + visit(child.id), 0);
    total.set(id, sum);
    return sum;
  };
  for (const root of index.children(null)) visit(root.id);
  return total;
}
