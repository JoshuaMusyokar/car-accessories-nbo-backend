import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetDb } from '../../../tests/helpers/db.ts';
import { createProduct } from '../../../tests/helpers/factories.ts';
import { makeApp, staffAuth } from '../../../tests/helpers/http.ts';
import { jpeg, png } from '../../../tests/helpers/images.ts';
import { prisma } from '../../lib/prisma.ts';

const app = makeApp();
beforeEach(resetDb);

type Image = { id: string; url: string; isPrimary: boolean; sortOrder: number };
const path = (url: string) => new URL(url).pathname;

async function setup() {
  const { header } = await staffAuth(app, 'INVENTORY_MANAGER');
  const product = await createProduct({ slug: 'with-images' });
  const base = `/api/v1/admin/products/${product.id}/images`;
  const upload = async (count = 1) => {
    let req = request(app).post(base).set('Authorization', header);
    for (let i = 0; i < count; i++) {
      req = req.attach('images', await jpeg(1200, 900), {
        filename: `p${i}.jpg`,
        contentType: 'image/jpeg',
      });
    }
    return req;
  };
  return { header, product, base, upload };
}

describe('product images', () => {
  it('uploads several images; the first becomes the main image on cards', async () => {
    const { upload } = await setup();
    const res = await upload(3);
    expect(res.status).toBe(201);
    const images = res.body.data as Image[];
    expect(images.map((i) => [i.isPrimary, i.sortOrder])).toEqual([
      [true, 0],
      [false, 1],
      [false, 2],
    ]);
    const more = await upload(1);
    expect((more.body.data as Image[]).filter((i) => i.isPrimary)).toHaveLength(1);

    const card = (await request(app).get('/api/v1/products')).body.data[0];
    expect(card.image.url).toBe(images[0]!.url);
    const detail = await request(app).get('/api/v1/products/with-images');
    expect(detail.body.data.images).toHaveLength(4);
    expect((await request(app).get(path(card.image.thumbUrl))).headers['content-type']).toBe(
      'image/webp',
    );
  });

  it('rejects fakes, wrong types, oversize and too many images', async () => {
    const { header, base, upload } = await setup();
    const fake = await request(app)
      .post(base)
      .set('Authorization', header)
      .attach('images', Buffer.from('<?php echo 1; ?>'), {
        filename: 'x.jpg',
        contentType: 'image/jpeg',
      });
    expect(fake.status).toBe(400);

    const mismatch = await request(app)
      .post(base)
      .set('Authorization', header)
      .attach('images', await png(), { filename: 'x.jpg', contentType: 'image/jpeg' });
    expect(mismatch.status).toBe(400);

    const gif = await request(app)
      .post(base)
      .set('Authorization', header)
      .attach('images', Buffer.from('GIF89a'), { filename: 'x.gif', contentType: 'image/gif' });
    expect(gif.status).toBe(400);

    const big = await request(app)
      .post(base)
      .set('Authorization', header)
      .attach('images', Buffer.concat([await jpeg(10, 10), Buffer.alloc(5 * 1024 * 1024 + 1)]), {
        filename: 'big.jpg',
        contentType: 'image/jpeg',
      });
    expect(big.status).toBe(413);

    expect((await request(app).post(base).set('Authorization', header)).status).toBe(400);
    expect((await upload(9)).status).toBe(400); // 8 per request
    for (let i = 0; i < 3; i++) await upload(4);
    const over = await upload(1);
    expect(over.status).toBe(400);
    expect(over.body.error.message).toContain('at most 12');
  });

  it('sets the main image, reorders, edits alt text and deletes with promotion', async () => {
    const { header, base, upload } = await setup();
    const [a, b, c] = (await upload(3)).body.data as Image[];

    const primary = await request(app)
      .patch(`${base}/${c!.id}/primary`)
      .set('Authorization', header);
    expect((primary.body.data as Image[]).find((i) => i.isPrimary)?.id).toBe(c!.id);

    expect(
      (
        await request(app)
          .patch(`${base}/reorder`)
          .set('Authorization', header)
          .send({ imageIds: [c!.id, a!.id] })
      ).status,
    ).toBe(400);
    const reordered = await request(app)
      .patch(`${base}/reorder`)
      .set('Authorization', header)
      .send({ imageIds: [b!.id, c!.id, a!.id] });
    expect((reordered.body.data as Image[]).map((i) => i.id)).toEqual([b!.id, c!.id, a!.id]);

    const alt = await request(app)
      .patch(`${base}/${a!.id}`)
      .set('Authorization', header)
      .send({ alt: 'Front view' });
    expect((alt.body.data as Image[]).find((i) => i.id === a!.id)).toMatchObject({
      alt: 'Front view',
    });

    const deleted = await request(app).delete(`${base}/${c!.id}`).set('Authorization', header);
    expect(deleted.status).toBe(200);
    const remaining = deleted.body.data as Image[];
    expect(remaining.map((i) => i.id)).toEqual([b!.id, a!.id]);
    expect(remaining[0]!.isPrimary).toBe(true); // next in order took over
    expect((await request(app).get(path(c!.url))).status).toBe(404);
  });

  it('keeps images scoped to their product and roles', async () => {
    const { base, upload } = await setup();
    const [image] = (await upload(1)).body.data as Image[];
    const other = await createProduct();
    const { header } = await staffAuth(app);
    expect(
      (
        await request(app)
          .delete(`/api/v1/admin/products/${other.id}/images/${image!.id}`)
          .set('Authorization', header)
      ).status,
    ).toBe(404);
    expect(
      (await request(app).get('/api/v1/admin/products/missing/images').set('Authorization', header))
        .status,
    ).toBe(404);

    const orders = await staffAuth(app, 'ORDER_MANAGER');
    expect((await request(app).get(base).set('Authorization', orders.header)).status).toBe(200);
    expect(
      (await request(app).delete(`${base}/${image!.id}`).set('Authorization', orders.header))
        .status,
    ).toBe(403);
    expect(await prisma.productImage.count()).toBe(1);
  });
});
