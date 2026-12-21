import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetDb } from '../../../tests/helpers/db.ts';
import { createSettings } from '../../../tests/helpers/factories.ts';
import { customerAuth, makeApp, staffAuth } from '../../../tests/helpers/http.ts';
import { jpeg } from '../../../tests/helpers/images.ts';
import { prisma } from '../../lib/prisma.ts';

const app = makeApp();
beforeEach(resetDb);

describe('store settings', () => {
  it('serves defaults before the seed and hides internal settings from the shop', async () => {
    const res = await request(app).get('/api/v1/settings/public');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toContain('public');
    expect(res.body.data).toMatchObject({
      storeName: 'Car Accessories NBO',
      currency: 'KES',
      logo: null,
      openingHours: [],
    });
    await createSettings({ orderAlertEmail: 'alerts@example.com' });
    const after = await request(app).get('/api/v1/settings/public');
    expect(after.body.data).not.toHaveProperty('orderAlertEmail');
    expect(after.body.data).not.toHaveProperty('defaultLowStockThreshold');
  });

  it('lets admins update only the fields they send, normalised and audited', async () => {
    const admin = await staffAuth(app, 'ADMIN');
    await createSettings({ paymentInstructions: 'Pay on delivery' });
    const res = await request(app)
      .patch('/api/v1/admin/settings')
      .set('Authorization', admin.header)
      .send({
        whatsappNumber: '0712 345 678',
        openingHours: [{ days: 'Mon–Sat', hours: '8:00–18:00' }],
        socialLinks: { instagram: 'https://instagram.com/example' },
        freeDeliveryThreshold: 7500,
        customerCancellableStatuses: ['PENDING', 'PENDING', 'PROCESSING'],
        highlights: ['Genuine products', 'Fast delivery in Nairobi'],
      });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      paymentInstructions: 'Pay on delivery',
      whatsappNumber: '254712345678',
      freeDeliveryThreshold: 7500,
      customerCancellableStatuses: ['PENDING', 'PROCESSING'],
      openingHours: [{ days: 'Mon–Sat', hours: '8:00–18:00' }],
    });
    const shop = await request(app).get('/api/v1/settings/public');
    expect(shop.body.data.highlights).toEqual(['Genuine products', 'Fast delivery in Nairobi']);
    expect(await prisma.auditLog.count({ where: { action: 'settings.update' } })).toBe(1);

    const cleared = await request(app)
      .patch('/api/v1/admin/settings')
      .set('Authorization', admin.header)
      .send({ openingHours: null, freeDeliveryThreshold: null });
    expect(cleared.body.data).toMatchObject({ openingHours: [], freeDeliveryThreshold: null });
  });

  it('validates input', async () => {
    const admin = await staffAuth(app, 'SUPER_ADMIN');
    const send = (body: object) =>
      request(app).patch('/api/v1/admin/settings').set('Authorization', admin.header).send(body);
    expect((await send({})).status).toBe(400);
    expect((await send({ currency: 'USD' })).status).toBe(400);
    expect((await send({ customerCancellableStatuses: ['SHIPPED'] })).status).toBe(400);
    expect((await send({ mapUrl: 'javascript:alert(1)' })).status).toBe(400);
    expect((await send({ socialLinks: { myspace: 'https://x.com' } })).status).toBe(400);
  });

  it('uploads and removes the logo', async () => {
    const admin = await staffAuth(app, 'ADMIN');
    const up = await request(app)
      .post('/api/v1/admin/settings/logo')
      .set('Authorization', admin.header)
      .attach('image', await jpeg(800, 400), 'logo.jpg');
    expect(up.status).toBe(200);
    expect(up.body.data.logo.thumbUrl).toMatch(/\/uploads\/branding\/[a-f0-9]{24}-sm\.webp$/);
    const gone = await request(app)
      .delete('/api/v1/admin/settings/logo')
      .set('Authorization', admin.header);
    expect(gone.body.data.logo).toBeNull();
  });

  it('lets other staff read but not change settings', async () => {
    const orders = await staffAuth(app, 'ORDER_MANAGER');
    expect(
      (await request(app).get('/api/v1/admin/settings').set('Authorization', orders.header)).status,
    ).toBe(200);
    expect(
      (
        await request(app)
          .patch('/api/v1/admin/settings')
          .set('Authorization', orders.header)
          .send({ tagline: 'x' })
      ).status,
    ).toBe(403);
    const me = await customerAuth(app);
    expect(
      (await request(app).get('/api/v1/admin/settings').set('Authorization', me.header)).status,
    ).toBe(401);
  });
});
