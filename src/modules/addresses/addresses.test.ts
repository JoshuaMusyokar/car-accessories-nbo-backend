import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetDb } from '../../../tests/helpers/db.ts';
import { createZone } from '../../../tests/helpers/factories.ts';
import { customerAuth, makeApp, staffAuth } from '../../../tests/helpers/http.ts';
import { prisma } from '../../lib/prisma.ts';

const app = makeApp();
beforeEach(resetDb);

const base = '/api/v1/account/addresses';
const home = {
  label: 'Home',
  recipientName: 'Wanjiru Test',
  phone: '0712 345 678',
  county: 'Nairobi',
  town: 'Westlands',
  area: 'Parklands',
  street: '',
};

describe('address book', () => {
  it('saves addresses, matches the zone and keeps one default', async () => {
    const { header } = await customerAuth(app);
    const westlands = await createZone({ name: 'Westlands', towns: ['westlands', 'Parklands'] });
    await createZone({ name: 'Kiambu', county: 'Kiambu', towns: [] });

    const first = await request(app).post(base).set('Authorization', header).send(home);
    expect(first.status).toBe(201);
    expect(first.body.data).toMatchObject({
      phone: '254712345678',
      isDefault: true,
      street: null,
      deliveryZone: { id: westlands.id, fee: 300 },
    });

    // County-wide zone (no towns listed) matches any town in that county.
    const second = await request(app)
      .post(base)
      .set('Authorization', header)
      .send({ ...home, label: 'Office', county: 'kiambu', town: 'Ruiru', isDefault: true });
    expect(second.body.data).toMatchObject({ isDefault: true, deliveryZone: { name: 'Kiambu' } });

    const list = await request(app).get(base).set('Authorization', header);
    expect(list.body.data.map((a: { label: string }) => a.label)).toEqual(['Office', 'Home']);
    expect(await prisma.address.count({ where: { isDefault: true } })).toBe(1);

    // An unknown place has no zone; checkout then asks the shopper to pick one.
    const far = await request(app)
      .patch(`${base}/${first.body.data.id}`)
      .set('Authorization', header)
      .send({ county: 'Turkana', town: 'Lodwar' });
    expect(far.body.data.deliveryZone).toBeNull();

    // The default cannot be switched off on its own.
    const off = await request(app)
      .patch(`${base}/${second.body.data.id}`)
      .set('Authorization', header)
      .send({ isDefault: false });
    expect(off.status).toBe(400);

    // Deleting the default promotes the other address.
    expect(
      (await request(app).delete(`${base}/${second.body.data.id}`).set('Authorization', header))
        .status,
    ).toBe(204);
    const after = await request(app).get(base).set('Authorization', header);
    expect(after.body.data).toHaveLength(1);
    expect(after.body.data[0].isDefault).toBe(true);
  });

  it('validates input and refuses an inactive zone', async () => {
    const { header } = await customerAuth(app);
    const bad = await request(app)
      .post(base)
      .set('Authorization', header)
      .send({ ...home, phone: '12345', extra: true });
    expect(bad.status).toBe(400);
    const closed = await createZone({ isActive: false });
    const res = await request(app)
      .post(base)
      .set('Authorization', header)
      .send({ ...home, deliveryZoneId: closed.id });
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toBe('deliveryZoneId');
  });

  it('keeps each customer to their own addresses and needs a shop sign-in', async () => {
    const one = await customerAuth(app);
    const two = await customerAuth(app);
    const mine = await request(app).post(base).set('Authorization', one.header).send(home);
    const id = mine.body.data.id as string;
    expect((await request(app).get(`${base}/${id}`).set('Authorization', two.header)).status).toBe(
      404,
    );
    expect(
      (await request(app).patch(`${base}/${id}`).set('Authorization', two.header).send(home))
        .status,
    ).toBe(404);
    expect(
      (await request(app).delete(`${base}/${id}`).set('Authorization', two.header)).status,
    ).toBe(404);
    expect((await request(app).get(base)).status).toBe(401);
    const staff = await staffAuth(app);
    expect((await request(app).get(base).set('Authorization', staff.header)).status).toBe(401);
  });

  it('caps the address book at 10', async () => {
    const { header, user } = await customerAuth(app);
    await prisma.address.createMany({
      data: Array.from({ length: 10 }, (_, i) => ({
        userId: user.id,
        recipientName: 'X',
        phone: '254712345678',
        county: 'Nairobi',
        town: `Town ${i}`,
        isDefault: i === 0,
      })),
    });
    expect((await request(app).post(base).set('Authorization', header).send(home)).status).toBe(
      400,
    );
  });
});
