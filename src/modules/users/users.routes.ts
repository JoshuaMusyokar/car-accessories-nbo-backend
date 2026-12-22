import { ROLES } from '../../config/roles.ts';
import { createApiRouter, type ApiRouter } from '../../lib/api-router.ts';
import { requireStaff } from '../../middleware/auth.ts';
import { idParam } from '../../utils/zod.ts';
import * as controller from './users.controller.ts';
import { createStaffBody, listStaffQuery, updateStaffBody } from './users.schema.ts';

/** /api/v1/admin/users: staff accounts and roles. Super Admin only. */
export function usersRoutes(): ApiRouter {
  const r = createApiRouter({
    path: '/admin/users',
    tag: 'Admin: Staff users',
    guard: requireStaff(ROLES.superAdmin),
  });

  r.get('/', { summary: 'List staff accounts', query: listStaffQuery }, controller.list);
  r.get('/:id', { summary: 'Get a staff account', params: idParam }, controller.get);
  r.post(
    '/',
    {
      summary: 'Add a staff member',
      description:
        'Without `password`, the staff member receives an email link (valid 72 hours) to set their own.',
      body: createStaffBody,
      status: 201,
    },
    controller.create,
  );
  r.patch(
    '/:id',
    {
      summary: 'Update a staff member (name, phone, role, status)',
      description:
        'Suspending or disabling signs them out everywhere. You cannot change your own role or status, and the last active Super Admin cannot be demoted.',
      params: idParam,
      body: updateStaffBody,
    },
    controller.update,
  );
  r.post(
    '/:id/revoke-sessions',
    { summary: 'Sign a staff member out of every device', params: idParam },
    controller.revokeSessions,
  );
  return r;
}
