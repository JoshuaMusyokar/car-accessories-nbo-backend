import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetDb } from '../../../tests/helpers/db.ts';
import {
  createBrand,
  createCategory,
  createProduct,
  createSettings,
} from '../../../tests/helpers/factories.ts';
import { makeApp, staffAuth } from '../../../tests/helpers/http.ts';
import { jpeg } from '../../../tests/helpers/images.ts';
import { prisma } from '../../lib/prisma.ts';

const app = makeApp();
beforeEach(resetDb);

const base = '/api/v1/admin/banners';
const day = 86_400_000;

describe('banners', () => {
  it('creates, schedules, orders and illustrates banners', async () => {
    const admin = await staffAuth(app, 'ADMIN');
    const post = (body: object) =>
      request(app).post(base).set('Authorization', admin.header).send(body);
    const a = await post({
      title: 'Seat covers week',
      ctaLabel: 'Shop now',
      ctaLink: '/products?category=seat-covers',
    });
    expect(a.status).toBe(201);
    expect(a.body.data).toMatchObject({
      placement: 'HERO',
      sortOrder: 0,
      isLive: true,
      image: null,
    });
    const b = await post({ title: 'Later', startsAt: new Date(Date.now() + day).toISOString() });
    expect(b.body.data).toMatchObject({ sortOrder: 1, isLive: false });
    await post({ title: 'Promo tile', placement: 'PROMO' });

    expect((await post({ title: 'Bad link', ctaLink: 'javascript:alert(1)' })).status).toBe(400);
    expect((await post({ title: 'Bad link', ctaLink: '//evil.example' })).status).toBe(400);
    const now = Date.now();
    expect(
      (
        await post({
          title: 'Backwards',
          startsAt: new Date(now + day).toISOString(),
          endsAt: new Date(now).toISOString(),
        })
      ).status,
    ).toBe(400);

    const ids = [b.body.data.id, a.body.data.id];
    const reordered = await request(app)
      .patch(`${base}/reorder`)
      .set('Authorization', admin.header)
      .send({ placement: 'HERO', ids });
    expect(reordered.body.data.map((x: { id: string }) => x.id)).toEqual(ids);
    expect(
      (
        await request(app)
          .patch(`${base}/reorder`)
          .set('Authorization', admin.header)
          .send({ placement: 'HERO', ids: [ids[0]] })
      ).status,
    ).toBe(400);

    const img = await request(app)
      .post(`${base}/${a.body.data.id}/image`)
      .set('Authorization', admin.header)
      .attach('image', await jpeg(2000, 750), 'hero.jpg');
    expect(img.body.data.image.url).toMatch(/\/uploads\/banners\/[a-f0-9]{24}\.webp$/);
    expect(img.body.data.mobileImage).toBeNull();
    const mobile = await request(app)
      .post(`${base}/${a.body.data.id}/image?variant=mobile`)
      .set('Authorization', admin.header)
      .attach('image', await jpeg(800, 1000), 'hero-m.jpg');
    expect(mobile.body.data.mobileImage.url).not.toBe(mobile.body.data.image.url);

    const off = await request(app)
      .patch(`${base}/${a.body.data.id}`)
      .set('Authorization', admin.header)
      .send({ isActive: false });
    expect(off.body.data.isLive).toBe(false);
    expect(
      (await request(app).delete(`${base}/${a.body.data.id}`).set('Authorization', admin.header))
        .status,
    ).toBe(204);
    expect(await prisma.banner.count()).toBe(2);
    expect(
      await prisma.auditLog.count({ where: { action: { startsWith: 'banner.' } } }),
    ).toBeGreaterThanOrEqual(6);
  });

  it('lets other staff read but not change banners', async () => {
    const stock = await staffAuth(app, 'INVENTORY_MANAGER');
    expect((await request(app).get(base).set('Authorization', stock.header)).status).toBe(200);
    expect(
      (await request(app).post(base).set('Authorization', stock.header).send({ title: 'x y' }))
        .status,
    ).toBe(403);
    expect((await request(app).get(base)).status).toBe(401);
  });
});

describe('home page', () => {
  it('returns live banners, featured categories and brands, rails and highlights in one call', async () => {
    await createSettings({});
    await prisma.storeSetting.update({
      where: { id: 'default' },
      data: { highlights: ['Genuine products'] },
    });
    const now = Date.now();
    await prisma.banner.createMany({
      data: [
        { title: 'Live', placement: 'HERO', sortOrder: 1 },
        { title: 'First', placement: 'HERO', sortOrder: 0 },
        { title: 'Expired', placement: 'HERO', endsAt: new Date(now - day) },
        { title: 'Off', placement: 'HERO', isActive: false },
        { title: 'Tile', placement: 'PROMO' },
      ],
    });
    const seats = await createCategory({ name: 'Seat Covers' });
    await prisma.category.update({ where: { id: seats.id }, data: { isFeatured: true } });
    const emptyFeatured = await createCategory({ name: 'Empty' });
    await prisma.category.update({ where: { id: emptyFeatured.id }, data: { isFeatured: true } });
    const brand = await createBrand({ name: '3M' });
    await prisma.brand.update({ where: { id: brand.id }, data: { isFeatured: true } });

    await createProduct({
      name: 'Featured cover',
      categoryId: seats.id,
      brandId: brand.id,
      isFeatured: true,
    });
    await createProduct({
      name: 'Best seller',
      categoryId: seats.id,
      isBestSeller: true,
      soldCount: 50,
    });
    await createProduct({
      name: 'Sale item',
      categoryId: seats.id,
      price: 2000,
      discountPrice: 1500,
    });
    await createProduct({
      name: 'Sold out featured',
      categoryId: seats.id,
      isFeatured: true,
      stockQuantity: 0,
    });
    await createProduct({ name: 'Draft', categoryId: seats.id, status: 'DRAFT', isFeatured: true });

    const res = await request(app).get('/api/v1/home');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toContain('public');
    const d = res.body.data;
    expect(d.hero.map((b: { title: string }) => b.title)).toEqual(['First', 'Live']);
    expect(d.promos.map((b: { title: string }) => b.title)).toEqual(['Tile']);
    expect(d.featuredCategories.map((c: { name: string }) => c.name)).toEqual(['Seat Covers']);
    expect(d.featuredBrands.map((b: { name: string }) => b.name)).toEqual(['3M']);
    expect(d.featuredProducts.map((p: { name: string }) => p.name)).toEqual(['Featured cover']);
    expect(d.bestSellers.map((p: { name: string }) => p.name)).toEqual(['Best seller']);
    expect(d.onSale.map((p: { name: string }) => p.name)).toEqual(['Sale item']);
    expect(d.newArrivals).toHaveLength(3);
    expect(d.highlights).toEqual(['Genuine products']);
    expect(JSON.stringify(d)).not.toContain('costPrice');
  });
});
