import { ROLES } from '../../config/roles.ts';
import { createApiRouter, type ApiRouter } from '../../lib/api-router.ts';
import { requireStaff } from '../../middleware/auth.ts';
import * as controller from './audit.controller.ts';
import { auditQuery } from './audit.schema.ts';

/** /api/v1/admin/audit-logs: who changed what, when. Super Admin and Admin, read only. */
export function auditRoutes(): ApiRouter {
  const r = createApiRouter({
    path: '/admin/audit-logs',
    tag: 'Admin: Audit log',
    guard: requireStaff(ROLES.management),
  });
  r.get(
    '/',
    {
      summary: 'Browse the audit log',
      description:
        "Every administrative write and admin sign-in, newest first. Filter by entity (e.g. `entityType=Order&entityId=…` for one order's history), by staff member, by action or action prefix (`order.`), and by Nairobi day.",
      query: auditQuery,
    },
    controller.list,
  );
  return r;
}
