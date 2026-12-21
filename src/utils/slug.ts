export function slugify(input: string): string {
  return input
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '') // strip accents: é → e
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/g, '');
}

/**
 * Appends -2, -3, ... until `exists` returns false. `exists` is called with
 * candidate slugs; pass the current record's id upstream to ignore itself.
 */
export async function ensureUniqueSlug(
  base: string,
  exists: (candidate: string) => Promise<boolean> | boolean,
): Promise<string> {
  const root = slugify(base) || 'item';
  let candidate = root;
  for (let n = 2; await exists(candidate); n++) {
    candidate = `${root}-${n}`;
  }
  return candidate;
}

export const slugSchemaPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
