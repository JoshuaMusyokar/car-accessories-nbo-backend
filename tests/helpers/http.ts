import type { Express } from 'express';
import request from 'supertest';
import { createApp, type AppOptions } from '../../src/app.ts';
import type { UserRole } from '../../src/generated/prisma/enums.ts';
import { createUser, PASSWORD } from './factories.ts';

export function makeApp(options: AppOptions = {}): Express {
  return createApp(options);
}

/** The "name=value" pair of a Set-Cookie header, ready to send back as Cookie. */
export function cookiePair(res: request.Response, name: string): string | undefined {
  const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
  return raw?.find((c) => c.startsWith(`${name}=`))?.split(';')[0];
}

export const storefrontCookie = (res: request.Response) => cookiePair(res, 'can_rt');
export const adminCookie = (res: request.Response) => cookiePair(res, 'can_admin_rt');

/** Signs in through the storefront and returns the user, Bearer header and refresh cookie. */
export async function customerAuth(app: Express) {
  const user = await createUser({ role: 'CUSTOMER' });
  const res = await request(app)
    .post('/api/v1/auth/login')
    .send({ identifier: user.email, password: PASSWORD });
  if (res.status !== 200)
    throw new Error(`Login failed: ${res.status} ${JSON.stringify(res.body)}`);
  return {
    user,
    header: `Bearer ${res.body.data.accessToken as string}`,
    cookie: storefrontCookie(res)!,
  };
}

/** Signs a staff member in through the admin and returns the user, Bearer header and cookie. */
export async function staffAuth(app: Express, role: UserRole = 'SUPER_ADMIN') {
  const user = await createUser({ role });
  const res = await request(app)
    .post('/api/v1/admin/auth/login')
    .send({ identifier: user.email, password: PASSWORD });
  if (res.status !== 200)
    throw new Error(`Login failed: ${res.status} ${JSON.stringify(res.body)}`);
  return {
    user,
    header: `Bearer ${res.body.data.accessToken as string}`,
    cookie: adminCookie(res)!,
  };
}

/** The token from the most recent emailed link in the test outbox. */
export async function lastEmailToken(): Promise<string> {
  const { testOutbox } = await import('../../src/lib/mailer.ts');
  const text = testOutbox.at(-1)?.text ?? '';
  const match = /[?&]token=([\w%-]+)/.exec(text);
  if (!match?.[1]) throw new Error('No emailed token found');
  return decodeURIComponent(match[1]);
}
