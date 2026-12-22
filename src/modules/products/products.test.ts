import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetDb } from '../../../tests/helpers/db.ts';
import {
  createBrand,
  createCategory,
  createMake,
  createProduct,
} from '../../../tests/helpers/factories.ts';
import { makeApp } from '../../../tests/helpers/http.ts';
import { prisma } from '../../lib/prisma.ts';

const app = makeApp();
beforeEach(resetDb);

const list = (query = '') => request(app).get(`/api/v1/products${query}`);
const names = (res: request.Response) => res.body.data.map((p: { name: string }) => p.name);
const day = 86_400_000;

describe('GET /products (storefront list)', () => {
  it('returns lean cards for active products only, with pagination', async () => {
    const category = await createCategory();
    await createProduct({ name: 'Visible', categoryId: category.id, costPrice: 400 });
    await createProduct({ name: 'Draft', categoryId: category.id, status: 'DRAFT' });
    await createProduct({ name: 'Archived', categoryId: category.id, status: 'ARCHIVED' });
    const hidden = await createCategory({ status: 'INACTIVE' });
    await createProduct({ name: 'In hidden category', categoryId: hidden.id });

    const res = await list('?limit=10');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toContain('public');
    expect(names(res)).toEqual(['Visible']);
    expect(res.body.meta).toEqual({ page: 1, limit: 10, total: 1, totalPages: 1 });
    const card = res.body.data[0];
    // Cards never carry admin-only or heavy fields.
    for (const key of [
      'costPrice',
      'viewCount',
      'soldCount',
      'description',
      'sku',
      'stockQuantity',
    ]) {
      expect(card).not.toHaveProperty(key);
    }
    expect(card).toMatchObject({
      price: 1000,
      onSale: false,
      stockStatus: 'IN_STOCK',
      image: null,
    });
  });

  it('filters by category including subcategories, and by brand', async () => {
    const mats = await createCategory({ slug: 'mats' });
    const rubber = await createCategory({ slug: 'rubber', parentId: mats.id });
    const other = await createCategory();
    const brand = await createBrand({ slug: 'baseus' });
    await createProduct({ name: 'Parent mat', categoryId: mats.id });
    await createProduct({ name: 'Rubber mat', categoryId: rubber.id, brandId: brand.id });
    await createProduct({ name: 'Charger', categoryId: other.id, brandId: brand.id });

    expect(names(await list('?category=mats&sort=name_asc'))).toEqual(['Parent mat', 'Rubber mat']);
    expect(names(await list('?category=rubber'))).toEqual(['Rubber mat']);
    expect(names(await list('?brand=baseus&sort=name_asc'))).toEqual(['Charger', 'Rubber mat']);
    expect(names(await list('?brand=baseus&category=mats'))).toEqual(['Rubber mat']);
    expect((await list('?category=unknown')).body.meta.total).toBe(0);
  });

  it('matches vehicles by make, model and year, always including universal products', async () => {
    const toyota = await createMake('Toyota', ['Fielder', 'Axio']);
    const subaru = await createMake('Subaru', ['Forester']);
    const fielder = toyota.models.find((m) => m.name === 'Fielder')!;
    await createProduct({ name: 'Universal' });
    await createProduct({
      name: 'Fielder 2012-2018',
      isUniversal: false,
      fitments: [{ makeId: toyota.id, modelId: fielder.id, yearFrom: 2012, yearTo: 2018 }],
    });
    await createProduct({
      name: 'Any Toyota',
      isUniversal: false,
      fitments: [{ makeId: toyota.id }],
    });
    await createProduct({
      name: 'Forester only',
      isUniversal: false,
      fitments: [{ makeId: subaru.id }],
    });

    const q = (s: string) => list(`${s}&sort=name_asc`).then(names);
    expect(await q('?make=toyota')).toEqual(['Any Toyota', 'Fielder 2012-2018', 'Universal']);
    expect(await q('?make=toyota&model=fielder&year=2015')).toEqual([
      'Any Toyota',
      'Fielder 2012-2018',
      'Universal',
    ]);
    expect(await q('?make=toyota&model=fielder&year=2020')).toEqual(['Any Toyota', 'Universal']);
    expect(await q('?make=toyota&model=axio')).toEqual(['Any Toyota', 'Universal']);
    expect(await q('?make=subaru')).toEqual(['Forester only', 'Universal']);
    expect((await list('?model=fielder')).status).toBe(400); // model needs a make
    expect((await list('?make=toyota&model=forester')).body.meta.total).toBe(0);
  });

  it('filters and sorts on the price customers pay now', async () => {
    const now = Date.now();
    await createProduct({ name: 'Sale 3000→1500', price: 3000, discountPrice: 1500 });
    await createProduct({ name: 'Regular 2000', price: 2000 });
    await createProduct({
      name: 'Expired sale 2500',
      price: 2500,
      discountPrice: 500,
      discountEndsAt: new Date(now - day),
    });
    await createProduct({
      name: 'Future sale 1000',
      price: 1000,
      discountPrice: 100,
      discountStartsAt: new Date(now + day),
    });

    expect(names(await list('?sort=price_asc'))).toEqual([
      'Future sale 1000',
      'Sale 3000→1500',
      'Regular 2000',
      'Expired sale 2500',
    ]);
    expect(names(await list('?minPrice=1200&maxPrice=2000&sort=price_desc'))).toEqual([
      'Regular 2000',
      'Sale 3000→1500',
    ]);
    const sale = await list('?onSale=true');
    expect(names(sale)).toEqual(['Sale 3000→1500']);
    expect(sale.body.data[0]).toMatchObject({
      price: 1500,
      originalPrice: 3000,
      discountPercent: 50,
    });
    expect((await list('?minPrice=5&maxPrice=1')).status).toBe(400);
  });

  it('searches name, SKU and brand word by word, safely', async () => {
    const brand = await createBrand({ name: 'Baseus' });
    await createProduct({ name: 'Leather Seat Covers', sku: 'SC-100' });
    await createProduct({ name: 'Seat Cushion', sku: 'CU-1' });
    await createProduct({ name: 'Fast Charger', brandId: brand.id });
    await createProduct({ name: '100% Cotton Cloth' });

    expect(names(await list('?q=seat%20cover'))).toEqual(['Leather Seat Covers']);
    expect(names(await list('?q=sc-100'))).toEqual(['Leather Seat Covers']);
    expect(names(await list('?q=baseus'))).toEqual(['Fast Charger']);
    expect(names(await list('?q=100%25'))).toEqual(['100% Cotton Cloth']);
    expect(names(await list(`?q=${encodeURIComponent('\'; DROP TABLE "Product"; --')}`))).toEqual(
      [],
    );
    expect(await prisma.product.count()).toBe(4);
  });

  it('puts out-of-stock products last and filters stock, featured and best sellers', async () => {
    await createProduct({
      name: 'Empty',
      stockQuantity: 0,
      publishedAt: new Date(Date.now() + 1000),
    });
    await createProduct({ name: 'Stocked', isFeatured: true, publishedAt: new Date() });
    await createProduct({ name: 'Popular', isBestSeller: true, publishedAt: new Date(0) });

    expect(names(await list())).toEqual(['Stocked', 'Popular', 'Empty']);
    expect(names(await list('?inStock=true'))).not.toContain('Empty');
    expect(names(await list('?featured=true'))).toEqual(['Stocked']);
    expect(names(await list('?bestSeller=true'))).toEqual(['Popular']);
    expect((await list('?limit=101')).status).toBe(400);
  });
});

describe('product page', () => {
  it('returns details with breadcrumb, fitments, specs and a low-stock hint', async () => {
    const parent = await createCategory({ name: 'Electronics', slug: 'electronics' });
    const child = await createCategory({ name: 'Chargers', slug: 'chargers', parentId: parent.id });
    const toyota = await createMake('Toyota', ['Fielder']);
    const product = await createProduct({
      name: 'USB-C Charger',
      slug: 'usb-c-charger',
      categoryId: child.id,
      stockQuantity: 3,
      costPrice: 300,
      isUniversal: false,
      fitments: [{ makeId: toyota.id, modelId: toyota.models[0]!.id, yearFrom: 2012 }],
    });
    await prisma.product.update({
      where: { id: product.id },
      data: { specs: [{ label: 'Output', value: '30 W' }] },
    });

    const res = await request(app).get('/api/v1/products/usb-c-charger');
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      name: 'USB-C Charger',
      stockStatus: 'LOW_STOCK',
      lowStockQuantity: 3,
      specs: [{ label: 'Output', value: '30 W' }],
      fitments: [
        {
          make: { name: 'Toyota', slug: 'toyota' },
          model: { name: 'Fielder', slug: 'fielder' },
          yearFrom: 2012,
          yearTo: null,
        },
      ],
    });
    expect(res.body.data.category.map((c: { slug: string }) => c.slug)).toEqual([
      'electronics',
      'chargers',
    ]);
    expect(res.body.data).not.toHaveProperty('costPrice');
  });

  it('is 404 for drafts and products in hidden categories', async () => {
    await createProduct({ slug: 'draft-thing', status: 'DRAFT' });
    const hidden = await createCategory({ status: 'INACTIVE' });
    await createProduct({ slug: 'hidden-thing', categoryId: hidden.id });
    expect((await request(app).get('/api/v1/products/draft-thing')).status).toBe(404);
    expect((await request(app).get('/api/v1/products/hidden-thing')).status).toBe(404);
    expect((await request(app).get('/api/v1/products/hidden-thing/related')).status).toBe(404);
  });

  it('suggests related products: same category first, in stock first', async () => {
    const category = await createCategory();
    const brand = await createBrand();
    await createProduct({ slug: 'main', categoryId: category.id, brandId: brand.id });
    await createProduct({
      name: 'Same category, empty',
      categoryId: category.id,
      stockQuantity: 0,
      soldCount: 99,
    });
    await createProduct({ name: 'Same category', categoryId: category.id });
    await createProduct({ name: 'Same brand', brandId: brand.id });
    await createProduct({ name: 'Unrelated' });
    await createProduct({ name: 'Draft sibling', categoryId: category.id, status: 'DRAFT' });

    const res = await request(app).get('/api/v1/products/main/related');
    expect(names(res)).toEqual(['Same category', 'Same category, empty', 'Same brand']);
  });

  it('suggests products and categories while typing', async () => {
    await createCategory({ name: 'Floor Mats', slug: 'floor-mats' });
    await createProduct({ name: 'Rubber Floor Mat' });
    const res = await request(app).get('/api/v1/products/suggest?q=floor');
    expect(res.status).toBe(200);
    expect(res.body.data.products.map((p: { name: string }) => p.name)).toEqual([
      'Rubber Floor Mat',
    ]);
    expect(res.body.data.categories).toEqual([{ name: 'Floor Mats', slug: 'floor-mats' }]);
    expect((await request(app).get('/api/v1/products/suggest?q=f')).status).toBe(400);
  });

  it('counts a view once per visitor per half hour', async () => {
    const product = await createProduct({ slug: 'viewed' });
    for (let i = 0; i < 3; i++) {
      expect((await request(app).post('/api/v1/products/viewed/view')).status).toBe(204);
    }
    expect((await prisma.product.findUnique({ where: { id: product.id } }))?.viewCount).toBe(1);
    expect((await request(app).post('/api/v1/products/missing/view')).status).toBe(204);
  });
});
