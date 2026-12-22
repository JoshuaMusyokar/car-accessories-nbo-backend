import { ROLES } from '../../config/roles.ts';
import { createApiRouter, type ApiRouter } from '../../lib/api-router.ts';
import { requireStaff } from '../../middleware/auth.ts';
import { publicCache } from '../../middleware/cache.ts';
import { uploadImage } from '../../middleware/upload.ts';
import * as controller from './settings.controller.ts';
import { updateSettingsBody } from './settings.schema.ts';

/** /api/v1/settings/public: store details for the storefront (cacheable). */
export function settingsRoutes(): ApiRouter {
  const r = createApiRouter({ path: '/settings', tag: 'Store' });
  r.router.use(publicCache);
  r.get(
    '/public',
    {
      summary: 'Store details: contacts, hours, socials, payment instructions, trust bar, SEO',
      description:
        'Internal settings (alert email, stock and cancellation rules) are not included.',
    },
    controller.getPublic,
  );
  return r;
}

/** /api/v1/admin/settings. All staff read; Super Admin and Admin change. */
export function adminSettingsRoutes(): ApiRouter {
  const r = createApiRouter({ path: '/admin/settings', tag: 'Admin: Settings' });
  const read = requireStaff(ROLES.staff);
  const write = requireStaff(ROLES.management);

  r.get('/', { summary: 'All store settings', guard: read }, controller.getAdmin);
  r.patch(
    '/',
    {
      summary: 'Update store settings (send only the fields that change)',
      description:
        'Phone numbers are normalised (0712… → 254712…). `customerCancellableStatuses` may hold PENDING, CONFIRMED and PROCESSING.',
      body: updateSettingsBody,
      guard: write,
    },
    controller.update,
  );
  r.post(
    '/logo',
    { summary: 'Upload the store logo', multipart: { field: 'image' }, guard: write },
    ...uploadImage('image'),
    controller.setLogo,
  );
  r.delete('/logo', { summary: 'Remove the store logo', guard: write }, controller.removeLogo);
  return r;
}
