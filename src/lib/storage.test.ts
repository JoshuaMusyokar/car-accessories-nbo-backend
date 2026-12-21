import { access, readdir } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { jpeg, png } from '../../tests/helpers/images.ts';
import { detectImageType } from '../utils/file-type.ts';
import {
  copyImage,
  deleteImage,
  imageSet,
  isLocalUpload,
  saveImage,
  uploadRoot,
} from './storage.ts';

const fileOf = (url: string) => path.join(uploadRoot, url.replace(/^.*\/uploads\//, ''));
const exists = (url: string) =>
  access(fileOf(url)).then(
    () => true,
    () => false,
  );

describe('file type detection', () => {
  it('reads magic bytes, not names', async () => {
    expect(detectImageType(await jpeg(10, 10))).toBe('jpeg');
    expect(detectImageType(await png(10, 10))).toBe('png');
    expect(
      detectImageType(
        await sharp(await png(10, 10))
          .webp()
          .toBuffer(),
      ),
    ).toBe('webp');
    expect(detectImageType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull();
    expect(detectImageType(Buffer.from('GIF89a'))).toBeNull();
  });
});

describe('image storage', () => {
  it('stores WebP at 1600, 800 and 400 px under a random name', async () => {
    const stored = await saveImage(await jpeg(2400, 1600), 'products');
    expect(stored.url).toMatch(/^\/uploads\/products\/[a-f0-9]{24}\.webp$/);
    expect(stored.mediumUrl).toBe(stored.url.replace('.webp', '-md.webp'));
    expect(stored.thumbUrl).toBe(stored.url.replace('.webp', '-sm.webp'));
    const widths = await Promise.all(
      [stored.url, stored.mediumUrl, stored.thumbUrl].map(async (u) => {
        const meta = await sharp(fileOf(u)).metadata();
        expect(meta.format).toBe('webp');
        return meta.width;
      }),
    );
    expect(widths).toEqual([1600, 800, 400]);
  });

  it('never enlarges a small image', async () => {
    const stored = await saveImage(await png(300, 200), 'brands');
    expect((await sharp(fileOf(stored.url)).metadata()).width).toBe(300);
    expect((await sharp(fileOf(stored.thumbUrl)).metadata()).width).toBe(300);
  });

  it('rejects data that only looks like an image', async () => {
    const fake = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from('not really')]);
    await expect(saveImage(fake, 'products')).rejects.toMatchObject({ status: 400 });
  });

  it('deletes every variant, copies, and maps URLs', async () => {
    const stored = await saveImage(await jpeg(500, 500), 'categories');
    const copy = await copyImage(`http://localhost:4000${stored.url}`, 'products');
    expect(await exists(copy.thumbUrl)).toBe(true);

    await deleteImage(stored.mediumUrl); // any variant identifies the image
    for (const u of [stored.url, stored.mediumUrl, stored.thumbUrl])
      expect(await exists(u)).toBe(false);
    expect(await exists(copy.url)).toBe(true);

    expect(imageSet(stored.url)).toEqual({
      url: `http://localhost:4000${stored.url}`,
      mediumUrl: `http://localhost:4000${stored.mediumUrl}`,
      thumbUrl: `http://localhost:4000${stored.thumbUrl}`,
    });
    expect(imageSet('https://cdn.example.com/logo.png')?.thumbUrl).toBe(
      'https://cdn.example.com/logo.png',
    );
    expect(isLocalUpload('/uploads/../etc/passwd')).toBe(false);
    await expect(deleteImage('/uploads/products/../../x.webp')).resolves.toBeUndefined();
    expect((await readdir(uploadRoot)).length).toBeGreaterThan(0);
  });
});
