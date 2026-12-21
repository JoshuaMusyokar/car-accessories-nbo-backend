import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetDb } from '../../../tests/helpers/db.ts';
import {
  createCategory,
  createCustomer,
  createMake,
  createProduct,
} from '../../../tests/helpers/factories.ts';
import { makeApp, staffAuth } from '../../../tests/helpers/http.ts';
import { jpeg } from '../../../tests/helpers/images.ts';
import { prisma } from '../../lib/prisma.ts';

const app = makeApp();
beforeEach(resetDb);

const api = '/api/v1/admin/products';

describe('creating products', () => {
  it('creates a draft with fitments, opening stock in the ledger, and an audit row', async () => {
    const { header, user } = await staffAuth(app, 'INVENTORY_MANAGER');
    const category = await createCategory();
    const toyota = await createMake('Toyota', ['Fielder']);
    const res = await request(app)
      .post(api)
      .set('Authorization', header)
      .send({
        name: '7D Floor Mats – Toyota Fielder',
        sku: 'mat-fld-7d',
        price: 9500,
        discountPrice: 7999.5,
        costPrice: 5200,
        categoryId: category.id,
        stockQuantity: 12,
        fitments: [
          { makeId: toyota.id, modelId: toyota.models[0]!.id, yearFrom: 2013, yearTo: 2020 },
        ],
        specs: [{ label: 'Material', value: 'TPE' }],
      });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      sku: 'MAT-FLD-7D',
      slug: '7d-floor-mats-toyota-fielder',
      status: 'DRAFT',
      isUniversal: false,
      regularPrice: 9500,
      discountPrice: 7999.5,
      price: 7999.5,
      costPrice: 5200,
      stockQuantity: 12,
      publishedAt: null,
    });
    expect(res.body.data.fitments).toHaveLength(1);

    const ledger = await prisma.inventoryTransaction.findMany({
      where: { productId: res.body.data.id },
    });
    expect(ledger).toEqual([
      expect.objectContaining({
        type: 'RESTOCK',
        quantityChange: 12,
        quantityAfter: 12,
        createdById: user.id,
      }),
    ]);
    expect(await prisma.auditLog.count({ where: { action: 'product.create' } })).toBe(1);
  });

  it('validates prices, references and uniqueness', async () => {
    const { header } = await staffAuth(app);
    const category = await createCategory();
    const toyota = await createMake('Toyota', ['Fielder']);
    const subaru = await createMake('Subaru');
    await createProduct({ sku: 'TAKEN-1' });
    const post = (body: object) =>
      request(app)
        .post(api)
        .set('Authorization', header)
        .send({ name: 'Thing', sku: 'NEW-1', price: 1000, categoryId: category.id, ...body });

    expect((await post({ discountPrice: 1000 })).status).toBe(400);
    expect((await post({ price: 10.005 })).status).toBe(400);
    expect((await post({ price: 0 })).status).toBe(400);
    expect((await post({ categoryId: 'missing' })).status).toBe(400);
    const wrongModel = await post({
      fitments: [{ makeId: subaru.id, modelId: toyota.models[0]!.id }],
    });
    expect(wrongModel.status).toBe(400);
    expect(wrongModel.body.error.details[0].path).toBe('fitments.0.modelId');
    expect(
      (await post({ fitments: [{ makeId: toyota.id, yearFrom: 2020, yearTo: 2010 }] })).status,
    ).toBe(400);
    expect(
      (
        await post({
          discountPrice: 500,
          discountStartsAt: '2026-12-24T00:00:00+03:00',
          discountEndsAt: '2026-12-23T00:00:00+03:00',
        })
      ).status,
    ).toBe(400);
    expect((await post({ sku: 'taken-1' })).status).toBe(409);
    expect((await post({ stockQuantity: -1 })).status).toBe(400);
    expect((await post({ viewCount: 5 })).status).toBe(400); // strict: unknown keys rejected
    expect((await post({})).status).toBe(201);
  });
});

describe('updating products', () => {
  it('keeps the slug, sets publishedAt once, replaces fitments and audits the change', async () => {
    const { header } = await staffAuth(app);
    const toyota = await createMake('Toyota');
    const product = await createProduct({ slug: 'stable-slug', status: 'DRAFT', price: 2000 });
    const patch = (body: object) =>
      request(app).patch(`${api}/${product.id}`).set('Authorization', header).send(body);

    const res = await patch({
      name: 'Renamed',
      status: 'ACTIVE',
      fitments: [{ makeId: toyota.id }],
    });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      name: 'Renamed',
      slug: 'stable-slug',
      isUniversal: false,
    });
    expect(res.body.data.publishedAt).not.toBeNull();
    const published = res.body.data.publishedAt;

    const again = await patch({ status: 'INACTIVE' });
    await patch({ status: 'ACTIVE', fitments: [] });
    const final = await request(app).get(`${api}/${product.id}`).set('Authorization', header);
    expect(again.body.data.status).toBe('INACTIVE');
    expect(final.body.data).toMatchObject({
      publishedAt: published,
      isUniversal: true,
      fitments: [],
    });

    const log = await prisma.auditLog.findFirst({
      where: { action: 'product.update' },
      orderBy: { createdAt: 'asc' },
    });
    expect(log?.changes).toMatchObject({
      before: { name: product.name },
      after: { name: 'Renamed' },
    });
  });

  it('checks a discount against the stored price and refuses stock edits', async () => {
    const { header } = await staffAuth(app);
    const product = await createProduct({ price: 2000, discountPrice: 1500 });
    const patch = (body: object) =>
      request(app).patch(`${api}/${product.id}`).set('Authorization', header).send(body);

    expect((await patch({ price: 1500 })).status).toBe(400);
    expect((await patch({ discountPrice: 2500 })).status).toBe(400);
    expect((await patch({ stockQuantity: 99 })).status).toBe(400);
    expect((await patch({})).status).toBe(400);
    const ok = await patch({ price: 1800, discountPrice: null });
    expect(ok.body.data).toMatchObject({ price: 1800, onSale: false, discountPrice: null });
    const log = await prisma.auditLog.findFirst({ where: { action: 'product.update' } });
    expect(log?.changes).toEqual({
      before: { price: '2000', discountPrice: '1500' },
      after: { price: '1800', discountPrice: null },
    });
  });
});

describe('listing, archiving and deleting', () => {
  it('lists all statuses but archived by default, with stock filters and the low-stock view', async () => {
    const { header } = await staffAuth(app, 'ORDER_MANAGER'); // read access
    await createProduct({ name: 'Draft', status: 'DRAFT', stockQuantity: 50 });
    await createProduct({ name: 'Low', stockQuantity: 2 });
    await createProduct({ name: 'Out', stockQuantity: 0 });
    await createProduct({ name: 'Custom alert', stockQuantity: 8, lowStockThreshold: 10 });
    await createProduct({ name: 'Gone', status: 'ARCHIVED', stockQuantity: 0 });
    const get = (q: string) =>
      request(app)
        .get(`${api}${q}`)
        .set('Authorization', header)
        .then((r) => r.body.data.map((p: { name: string }) => p.name));

    expect((await get('?sort=name_asc')).sort()).toEqual(['Custom alert', 'Draft', 'Low', 'Out']);
    expect(await get('?status=ARCHIVED')).toEqual(['Gone']);
    expect(await get('/low-stock')).toEqual(['Out', 'Low', 'Custom alert']);
    expect(await get('?stock=OUT_OF_STOCK&status=ACTIVE,ARCHIVED&sort=name_asc')).toEqual([
      'Gone',
      'Out',
    ]);
    const row = (await request(app).get(`${api}?q=custom`).set('Authorization', header)).body
      .data[0];
    expect(row).toMatchObject({
      lowStockThreshold: 10,
      stockStatus: 'LOW_STOCK',
      category: expect.any(Object),
    });
  });

  it('archives by default and only lets admins hard-delete never-ordered products', async () => {
    const inventory = await staffAuth(app, 'INVENTORY_MANAGER');
    const admin = await staffAuth(app, 'ADMIN');
    const product = await createProduct({ isFeatured: true });
    const del = (header: string, q = '') =>
      request(app).delete(`${api}/${product.id}${q}`).set('Authorization', header);

    expect((await del(inventory.header)).status).toBe(204);
    expect(await prisma.product.findUnique({ where: { id: product.id } })).toMatchObject({
      status: 'ARCHIVED',
      isFeatured: false,
    });
    expect((await del(inventory.header, '?hard=true')).status).toBe(403);

    const customer = await createCustomer();
    await prisma.order.create({
      data: {
        orderNumber: 'CAN-2612-00001',
        userId: customer.id,
        customerName: 'Test Customer',
        customerEmail: customer.email,
        customerPhone: '254700000000',
        subtotal: 1000,
        totalAmount: 1000,
        deliveryMethod: 'PICKUP',
        items: {
          create: {
            productId: product.id,
            productName: product.name,
            sku: product.sku,
            unitPrice: 1000,
            quantity: 1,
            subtotal: 1000,
          },
        },
      },
    });
    expect((await del(admin.header, '?hard=true')).status).toBe(409);

    const fresh = await createProduct();
    const gone = await request(app)
      .delete(`${api}/${fresh.id}?hard=true`)
      .set('Authorization', admin.header);
    expect(gone.status).toBe(204);
    expect(await prisma.product.findUnique({ where: { id: fresh.id } })).toBeNull();
  });
});

describe('duplicate and bulk actions', () => {
  it('duplicates as a draft with new SKU, slug, copied images and no stock', async () => {
    const { header } = await staffAuth(app);
    const toyota = await createMake('Toyota');
    const source = await createProduct({
      name: 'Seat Cover Black',
      sku: 'SC-BLK',
      stockQuantity: 9,
      isUniversal: false,
      fitments: [{ makeId: toyota.id }],
    });
    await request(app)
      .post(`${api}/${source.id}/images`)
      .set('Authorization', header)
      .attach('images', await jpeg(800, 800), { filename: 'a.jpg', contentType: 'image/jpeg' });

    const first = await request(app)
      .post(`${api}/${source.id}/duplicate`)
      .set('Authorization', header);
    const second = await request(app)
      .post(`${api}/${source.id}/duplicate`)
      .set('Authorization', header);
    expect(first.status).toBe(201);
    expect(first.body.data).toMatchObject({
      sku: 'SC-BLK-COPY',
      status: 'DRAFT',
      stockQuantity: 0,
      isUniversal: false,
    });
    expect(second.body.data.sku).toBe('SC-BLK-COPY-2');
    expect(first.body.data.slug).not.toBe(second.body.data.slug);
    expect(first.body.data.fitments).toHaveLength(1);
    expect(first.body.data.images).toHaveLength(1);
    const copyPath = new URL(first.body.data.images[0].url).pathname;
    expect((await request(app).get(copyPath)).status).toBe(200);
  });

  it('applies a percent discount in whole shillings and skips what it cannot discount', async () => {
    const { header } = await staffAuth(app);
    const a = await createProduct({ price: 6999 });
    const b = await createProduct({ price: 1 });
    const res = await request(app)
      .patch(`${api}/bulk`)
      .set('Authorization', header)
      .send({
        action: 'applyDiscount',
        ids: [a.id, b.id],
        percent: 15,
        endsAt: '2027-01-05T00:00:00+03:00',
      });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      action: 'applyDiscount',
      updated: 1,
      skipped: [{ id: b.id, reason: expect.any(String) }],
    });
    const updated = await prisma.product.findUnique({ where: { id: a.id } });
    expect(updated?.discountPrice?.toString()).toBe('5949'); // 6999 × 0.85 = 5949.15 → 5949
    expect(updated?.discountEndsAt?.toISOString()).toBe('2027-01-04T21:00:00.000Z');
  });

  it('runs status and category actions all-or-nothing', async () => {
    const { header } = await staffAuth(app);
    const drafts = [
      await createProduct({ status: 'DRAFT' }),
      await createProduct({ status: 'DRAFT' }),
    ];
    const ids = drafts.map((p) => p.id);
    const bulk = (body: object) =>
      request(app).patch(`${api}/bulk`).set('Authorization', header).send(body);

    expect((await bulk({ action: 'activate', ids: [...ids, 'missing'] })).status).toBe(404);
    expect(await prisma.product.count({ where: { status: 'ACTIVE' } })).toBe(0);

    const res = await bulk({ action: 'activate', ids });
    expect(res.body.data.updated).toBe(2);
    expect(
      await prisma.product.count({ where: { status: 'ACTIVE', publishedAt: { not: null } } }),
    ).toBe(2);

    const target = await createCategory();
    expect((await bulk({ action: 'setCategory', ids, categoryId: target.id })).status).toBe(200);
    expect(await prisma.product.count({ where: { categoryId: target.id } })).toBe(2);
    expect((await bulk({ action: 'setCategory', ids, categoryId: 'missing' })).status).toBe(400);
    expect((await bulk({ action: 'explode', ids })).status).toBe(400);
    expect((await bulk({ action: 'feature', ids: [ids[0], ids[0]] })).status).toBe(400);
    expect(await prisma.auditLog.count({ where: { action: 'product.bulk_activate' } })).toBe(1);
  });

  it('is closed to order managers for writes', async () => {
    const { header } = await staffAuth(app, 'ORDER_MANAGER');
    const product = await createProduct();
    expect(
      (await request(app).get(`${api}/${product.id}`).set('Authorization', header)).status,
    ).toBe(200);
    expect(
      (
        await request(app)
          .patch(`${api}/${product.id}`)
          .set('Authorization', header)
          .send({ name: 'x' })
      ).status,
    ).toBe(403);
    expect((await request(app).get(api)).status).toBe(401);
  });
});
