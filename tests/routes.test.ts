/**
 * Sweeps every registered route: the auth and role rules each guard declares
 * are actually enforced, and the OpenAPI document matches them. New routes are
 * covered automatically.
 */
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { STAFF_ROLES } from '../src/config/roles.ts';
import type { UserRole } from '../src/generated/prisma/enums.ts';
import { getOpenApiDocument, routeTable, type RouteEntry } from '../src/lib/openapi.ts';
import { resetDb } from './helpers/db.ts';
import { customerAuth, makeApp, staffAuth } from './helpers/http.ts';

const app = makeApp();
const tokens: Partial<Record<UserRole, string>> = {};

beforeAll(async () => {
  await resetDb();
  tokens.CUSTOMER = (await customerAuth(app)).header;
  for (const role of STAFF_ROLES) tokens[role] = (await staffAuth(app, role)).header;
});

const label = (r: RouteEntry) => `${r.method.toUpperCase()} ${r.path}`;
const call = (r: RouteEntry, header?: string) => {
  let req = request(app)[r.method](r.path.replace(/:[A-Za-z0-9_]+/g, 'zz-missing'));
  if (header) req = req.set('Authorization', header);
  return r.method === 'get' || r.method === 'delete' ? req : req.send({});
};
const protectedRoutes = () => routeTable.filter((r) => r.access && r.access.kind !== 'optional');

describe('every route', () => {
  it('declares its access consistently', () => {
    expect(routeTable.length).toBeGreaterThan(150);
    for (const r of routeTable) {
      const isAdmin =
        r.path.startsWith('/api/v1/admin/') && !r.path.startsWith('/api/v1/admin/auth/');
      if (isAdmin || r.path.startsWith('/api/v1/reports/')) {
        expect(r.access?.kind, label(r)).toBe('staff');
      }
      const needsToken = Boolean(r.access && r.access.kind !== 'optional');
      expect(r.secured, `${label(r)} documented as secured`).toBe(needsToken);
    }
  });

  it('refuses requests without a token, or with a forged one', async () => {
    for (const r of protectedRoutes()) {
      const res = await call(r);
      expect(res.status, label(r)).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    }
    const forged = await call(protectedRoutes()[0]!, 'Bearer eyJhbGciOiJub25lIn0.e30.');
    expect(forged.status).toBe(401);
  });

  it('keeps customers out of the admin and staff out of the shopper routes', async () => {
    for (const r of protectedRoutes()) {
      if (r.access?.kind === 'staff') {
        expect((await call(r, tokens.CUSTOMER)).status, label(r)).toBe(401);
      }
      if (r.access?.kind === 'shopper') {
        expect((await call(r, tokens.ADMIN)).status, label(r)).toBe(401);
      }
    }
  });

  it('refuses staff whose role does not cover the route', async () => {
    let checked = 0;
    for (const r of protectedRoutes()) {
      if (r.access?.kind !== 'staff') continue;
      const allowed = r.access.roles;
      for (const role of STAFF_ROLES.filter((x) => !allowed.includes(x))) {
        const res = await call(r, tokens[role]);
        expect(res.status, `${label(r)} as ${role}`).toBe(403);
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(50);
  });

  it('never answers nonsense input with a 500', async () => {
    // Each route called as someone it accepts, with ids that do not exist and an empty body.
    for (const r of routeTable) {
      const kind = r.access?.kind;
      const header = kind === 'staff' ? tokens.SUPER_ADMIN : kind ? tokens.CUSTOMER : undefined;
      const res = await call(r, header);
      expect(res.status, `${label(r)} → ${JSON.stringify(res.body)}`).toBeLessThan(500);
      if (res.status >= 400) expect(res.body.success, label(r)).toBe(false);
    }
  });

  it('is documented with its access rule and error responses', () => {
    const doc = getOpenApiDocument();
    for (const r of routeTable) {
      const path = r.path.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
      const op = doc.paths[path]?.[r.method];
      expect(op, label(r)).toBeDefined();
      expect(op!.summary, label(r)).toBeTruthy();
      expect(op!.description, label(r)).toContain('**Access:**');
      expect(op!.responses.default, label(r)).toBeDefined();
      if (r.secured) expect(op!.responses['401'], label(r)).toBeDefined();
      if (r.validated) expect(op!.responses['400'], label(r)).toBeDefined();
    }
    expect(doc.components?.schemas?.Error).toBeDefined();
  });
});
