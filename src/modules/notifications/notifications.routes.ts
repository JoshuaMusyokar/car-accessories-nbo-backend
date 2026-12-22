import type { RequestHandler } from 'express';
import { createApiRouter, type ApiRouter } from '../../lib/api-router.ts';
import { requireShopper, requireStaff } from '../../middleware/auth.ts';
import { idParam } from '../../utils/zod.ts';
import * as controller from './notifications.controller.ts';
import { listNotificationsQuery } from './notifications.schema.ts';

function build(path: string, tag: string, guard: RequestHandler): ApiRouter {
  const r = createApiRouter({ path, tag, secured: true });
  r.get(
    '/',
    {
      summary: 'My notifications, newest first',
      description: '`meta.unread` is the unread total (for the badge).',
      query: listNotificationsQuery,
      guard,
    },
    controller.list,
  );
  r.get('/unread-count', { summary: 'Unread count (cheap to poll)', guard }, controller.unread);
  r.patch('/read-all', { summary: 'Mark all as read', guard }, controller.readAll);
  r.delete('/read', { summary: 'Delete all read notifications', guard }, controller.clearRead);
  r.patch('/:id/read', { summary: 'Mark one as read', params: idParam, guard }, controller.read);
  r.delete(
    '/:id',
    { summary: 'Delete one', params: idParam, status: 204, guard },
    controller.remove,
  );
  return r;
}

/** /api/v1/notifications: a signed-in customer's notifications (order updates). */
export const notificationsRoutes = () => build('/notifications', 'Account', requireShopper);

/** /api/v1/admin/notifications: a staff member's notifications (new orders, low stock, reviews). */
export const adminNotificationsRoutes = () =>
  build('/admin/notifications', 'Admin: Notifications', requireStaff());
