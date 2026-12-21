import { ROLES } from '../../config/roles.ts';
import { createApiRouter, type ApiRouter } from '../../lib/api-router.ts';
import { requireStaff } from '../../middleware/auth.ts';
import { publicCache } from '../../middleware/cache.ts';
import { uploadImage } from '../../middleware/upload.ts';
import { idParam, slugParam } from '../../utils/zod.ts';
import * as controller from './brands.controller.ts';
import {
  adminBrandsQuery,
  createBrandBody,
  publicBrandsQuery,
  updateBrandBody,
} from './brands.schema.ts';

/** /api/v1/brands */
export function brandsRoutes(): ApiRouter {
  const r = createApiRouter({ path: '/brands', tag: 'Brands' });
  r.router.use(publicCache);
  r.get(
    '/',
    { summary: 'Active brands with product counts', query: publicBrandsQuery },
    controller.publicList,
  );
  r.get('/:slug', { summary: 'A brand', params: slugParam }, controller.publicDetail);
  return r;
}

/** /api/v1/admin/brands. Any staff member can read; catalogue roles can change. */
export function adminBrandsRoutes(): ApiRouter {
  const r = createApiRouter({ path: '/admin/brands', tag: 'Admin: Brands' });
  const read = requireStaff(ROLES.staff);
  const write = requireStaff(ROLES.catalog);

  r.get('/', { summary: 'All brands', query: adminBrandsQuery, guard: read }, controller.adminList);
  r.get('/:id', { summary: 'A brand', params: idParam, guard: read }, controller.adminGet);
  r.post(
    '/',
    { summary: 'Create a brand', body: createBrandBody, status: 201, guard: write },
    controller.create,
  );
  r.patch(
    '/:id',
    { summary: 'Update a brand', params: idParam, body: updateBrandBody, guard: write },
    controller.update,
  );
  r.delete(
    '/:id',
    {
      summary: 'Delete a brand without products',
      description: 'Blocked (409) while products use it: deactivate it instead.',
      params: idParam,
      status: 204,
      guard: write,
    },
    controller.remove,
  );
  r.post(
    '/:id/logo',
    {
      summary: 'Upload the brand logo',
      params: idParam,
      multipart: { field: 'image' },
      guard: write,
    },
    ...uploadImage('image'),
    controller.setLogo,
  );
  r.delete(
    '/:id/logo',
    { summary: 'Remove the brand logo', params: idParam, guard: write },
    controller.removeLogo,
  );
  return r;
}
