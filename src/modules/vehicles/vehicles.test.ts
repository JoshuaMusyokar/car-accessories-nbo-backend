import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetDb } from '../../../tests/helpers/db.ts';
import { createMake, createProduct } from '../../../tests/helpers/factories.ts';
import { makeApp, staffAuth } from '../../../tests/helpers/http.ts';
import { prisma } from '../../lib/prisma.ts';

const app = makeApp();
beforeEach(resetDb);

describe('vehicles', () => {
  it('serves makes and their models for the fitment selector', async () => {
    await createMake('Toyota', ['Fielder', 'Axio']);
    await createMake('Subaru', ['Forester']);
    const makes = await request(app).get('/api/v1/vehicles/makes');
    expect(makes.status).toBe(200);
    expect(makes.body.data.map((m: { slug: string }) => m.slug)).toEqual(['subaru', 'toyota']);
    expect(makes.body.data[1].modelCount).toBe(2);

    const models = await request(app).get('/api/v1/vehicles/makes/toyota/models');
    expect(models.body.data.map((m: { name: string }) => m.name)).toEqual(['Axio', 'Fielder']);
    expect((await request(app).get('/api/v1/vehicles/makes/tesla/models')).status).toBe(404);
  });

  it('manages makes and models, keeping names unique within a make', async () => {
    const { header } = await staffAuth(app);
    const make = await request(app)
      .post('/api/v1/admin/vehicles/makes')
      .set('Authorization', header)
      .send({ name: 'Land Rover', isFeatured: true });
    expect(make.status).toBe(201);
    expect(make.body.data.slug).toBe('land-rover');
    const makeId = make.body.data.id as string;

    const addModel = (name: string) =>
      request(app)
        .post(`/api/v1/admin/vehicles/makes/${makeId}/models`)
        .set('Authorization', header)
        .send({ name });
    expect((await addModel('Discovery')).status).toBe(201);
    expect((await addModel('discovery')).status).toBe(409);
    const other = await createMake('Other', ['Discovery']); // same name under another make is fine
    expect(other.models).toHaveLength(1);

    const list = await request(app)
      .get(`/api/v1/admin/vehicles/makes/${makeId}/models`)
      .set('Authorization', header);
    expect(list.body.data).toEqual([
      expect.objectContaining({ name: 'Discovery', fitmentCount: 0 }),
    ]);
  });

  it('blocks deleting makes and models that products fit', async () => {
    const { header } = await staffAuth(app);
    const toyota = await createMake('Toyota', ['Fielder', 'Axio']);
    const fielder = toyota.models.find((m) => m.name === 'Fielder')!;
    await createProduct({
      isUniversal: false,
      fitments: [{ makeId: toyota.id, modelId: fielder.id }],
    });

    const del = (path: string) =>
      request(app).delete(`/api/v1/admin/vehicles${path}`).set('Authorization', header);
    expect((await del(`/models/${fielder.id}`)).status).toBe(409);
    expect((await del(`/makes/${toyota.id}`)).status).toBe(409);

    const axio = toyota.models.find((m) => m.name === 'Axio')!;
    expect((await del(`/models/${axio.id}`)).status).toBe(204);

    const unused = await createMake('Unused', ['A', 'B']);
    expect((await del(`/makes/${unused.id}`)).status).toBe(204);
    expect(await prisma.vehicleModel.count({ where: { makeId: unused.id } })).toBe(0);
  });

  it('is read-only for order managers', async () => {
    const { header } = await staffAuth(app, 'ORDER_MANAGER');
    expect(
      (await request(app).get('/api/v1/admin/vehicles/makes').set('Authorization', header)).status,
    ).toBe(200);
    expect(
      (
        await request(app)
          .post('/api/v1/admin/vehicles/makes')
          .set('Authorization', header)
          .send({ name: 'Nope' })
      ).status,
    ).toBe(403);
  });
});
