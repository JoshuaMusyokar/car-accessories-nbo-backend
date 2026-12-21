import { randomBytes } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { IMAGES } from '../config/constants.ts';
import { env, urls } from '../config/env.ts';
import { badRequest } from '../utils/api-error.ts';
import { logger } from './logger.ts';

export type ImageFolder = 'products' | 'categories' | 'brands' | 'makes' | 'banners' | 'branding';
const FOLDERS: readonly ImageFolder[] = [
  'products',
  'categories',
  'brands',
  'makes',
  'banners',
  'branding',
];

/** Stored values are root-relative (/uploads/products/<hex>.webp); mappers make them absolute. */
export interface StoredImage {
  /** 1600 px wide (or the original width, if smaller). */
  url: string;
  /** 800 px */
  mediumUrl: string;
  /** 400 px */
  thumbUrl: string;
}

/** Storage driver contract: swap LocalDiskStorage for S3/Spaces later without touching callers. */
interface StorageDriver {
  put(key: string, data: Buffer): Promise<void>;
  get(key: string): Promise<Buffer>;
  remove(key: string): Promise<void>;
}

export const UPLOADS_ROUTE = '/uploads';
export const uploadRoot = path.resolve(env.UPLOAD_DIR);

class LocalDiskStorage implements StorageDriver {
  constructor(private readonly root: string) {}

  private resolve(key: string): string {
    const full = path.resolve(this.root, key);
    if (!full.startsWith(this.root + path.sep)) throw new Error('Invalid storage key');
    return full;
  }

  async put(key: string, data: Buffer): Promise<void> {
    const full = this.resolve(key);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, data);
  }

  async get(key: string): Promise<Buffer> {
    return readFile(this.resolve(key));
  }

  async remove(key: string): Promise<void> {
    try {
      await unlink(this.resolve(key));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
  }
}

const driver: StorageDriver = new LocalDiskStorage(uploadRoot);

const VARIANTS = [
  { suffix: '', width: IMAGES.widths.large },
  { suffix: '-md', width: IMAGES.widths.medium },
  { suffix: '-sm', width: IMAGES.widths.thumb },
] as const;

const KEY_PATTERN = new RegExp(`^(${FOLDERS.join('|')})/([a-f0-9]{24})(?:-md|-sm)?\\.webp$`);

/** "products/<hex>" for any of our image URLs (any variant, relative or absolute); null otherwise. */
function baseKey(url: string): string | null {
  let p = url;
  if (p.startsWith(urls.api)) p = p.slice(urls.api.length);
  if (!p.startsWith(`${UPLOADS_ROUTE}/`)) return null;
  const match = KEY_PATTERN.exec(p.slice(UPLOADS_ROUTE.length + 1));
  return match ? `${match[1]}/${match[2]}` : null;
}

export function isLocalUpload(url: string): boolean {
  return baseKey(url) !== null;
}

/** Absolute URL for API responses. External URLs are returned unchanged. */
export function publicUrl(url: string): string;
export function publicUrl(url: string | null | undefined): string | null;
export function publicUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  if (/^https?:\/\//i.test(url)) return url;
  return `${urls.api}${url.startsWith('/') ? '' : '/'}${url}`;
}

/**
 * The three absolute URLs of a single-image field (category image, brand logo).
 * External URLs have no variants, so all three are the same.
 */
export function imageSet(url: string | null | undefined): StoredImage | null {
  if (!url) return null;
  const key = baseKey(url);
  if (!key) return { url, mediumUrl: url, thumbUrl: url };
  return {
    url: publicUrl(`${UPLOADS_ROUTE}/${key}.webp`),
    mediumUrl: publicUrl(`${UPLOADS_ROUTE}/${key}-md.webp`),
    thumbUrl: publicUrl(`${UPLOADS_ROUTE}/${key}-sm.webp`),
  };
}

/**
 * Decodes the upload (EXIF-rotated), resizes it to 1600/800/400 px wide (never
 * enlarging) and writes WebP files under a random name. A file that is not a
 * decodable image is rejected with a 400.
 */
export async function saveImage(buffer: Buffer, folder: ImageFolder): Promise<StoredImage> {
  const key = `${folder}/${randomBytes(12).toString('hex')}`;
  let outputs: Buffer[];
  try {
    const base = sharp(buffer, { failOn: 'error', limitInputPixels: 60_000_000 }).rotate();
    outputs = await Promise.all(
      VARIANTS.map((v) =>
        base
          .clone()
          .resize({ width: v.width, withoutEnlargement: true })
          .webp({ quality: IMAGES.webpQuality })
          .toBuffer(),
      ),
    );
  } catch {
    throw badRequest('Image could not be processed');
  }
  await Promise.all(VARIANTS.map((v, i) => driver.put(`${key}${v.suffix}.webp`, outputs[i]!)));
  return {
    url: `${UPLOADS_ROUTE}/${key}.webp`,
    mediumUrl: `${UPLOADS_ROUTE}/${key}-md.webp`,
    thumbUrl: `${UPLOADS_ROUTE}/${key}-sm.webp`,
  };
}

/** Deletes an image and its variants. Never throws: a leftover file is logged, not fatal. */
export async function deleteImage(url: string | null | undefined): Promise<void> {
  if (!url) return;
  const key = baseKey(url);
  if (!key) return;
  try {
    await Promise.all(VARIANTS.map((v) => driver.remove(`${key}${v.suffix}.webp`)));
  } catch (err) {
    logger.warn({ err, url }, 'Failed to delete image');
  }
}

export async function deleteImages(list: Iterable<string | null | undefined>): Promise<void> {
  await Promise.all([...list].map((u) => deleteImage(u)));
}

/** Copies an image and its variants to a new random name (duplicating a product). */
export async function copyImage(url: string, folder: ImageFolder): Promise<StoredImage> {
  const key = baseKey(url);
  if (!key) return { url, mediumUrl: url, thumbUrl: url };
  const newKey = `${folder}/${randomBytes(12).toString('hex')}`;
  await Promise.all(
    VARIANTS.map(async (v) =>
      driver.put(`${newKey}${v.suffix}.webp`, await driver.get(`${key}${v.suffix}.webp`)),
    ),
  );
  return {
    url: `${UPLOADS_ROUTE}/${newKey}.webp`,
    mediumUrl: `${UPLOADS_ROUTE}/${newKey}-md.webp`,
    thumbUrl: `${UPLOADS_ROUTE}/${newKey}-sm.webp`,
  };
}
