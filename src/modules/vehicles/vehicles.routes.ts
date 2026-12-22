import { ROLES } from '../../config/roles.ts';
import { createApiRouter, type ApiRouter } from '../../lib/api-router.ts';
import { requireStaff } from '../../middleware/auth.ts';
import { publicCache } from '../../middleware/cache.ts';
import { uploadImage } from '../../middleware/upload.ts';
import { idParam } from '../../utils/zod.ts';
import * as controller from './vehicles.controller.ts';
import {
  createMakeBody,
  createModelBody,
  makeSlugParam,
  makesQuery,
  updateMakeBody,
  updateModelBody,
} from './vehicles.schema.ts';

/** /api/v1/vehicles: the make → model selector of the "fits your car" filter. */
export function vehiclesRoutes(): ApiRouter {
  const r = createApiRouter({ path: '/vehicles', tag: 'Vehicles' });
  r.router.use(publicCache);
  r.get('/makes', { summary: 'Vehicle makes', query: makesQuery }, controller.publicMakes);
  r.get(
    '/makes/:slug/models',
    { summary: 'Models of a make', params: makeSlugParam },
    controller.publicModels,
  );
  return r;
}

/** /api/v1/admin/vehicles. Any staff member can read; catalogue roles can change. */
export function adminVehiclesRoutes(): ApiRouter {
  const r = createApiRouter({ path: '/admin/vehicles', tag: 'Admin: Vehicles' });
  const read = requireStaff(ROLES.staff);
  const write = requireStaff(ROLES.catalog);

  r.get('/makes', { summary: 'All makes with usage counts', guard: read }, controller.adminMakes);
  r.get('/makes/:id', { summary: 'A make', params: idParam, guard: read }, controller.adminMake);
  r.post(
    '/makes',
    { summary: 'Add a make', body: createMakeBody, status: 201, guard: write },
    controller.createMake,
  );
  r.patch(
    '/makes/:id',
    { summary: 'Update a make', params: idParam, body: updateMakeBody, guard: write },
    controller.updateMake,
  );
  r.delete(
    '/makes/:id',
    {
      summary: 'Delete a make and its models',
      description: 'Blocked (409) while any product lists the make or one of its models as a fit.',
      params: idParam,
      status: 204,
      guard: write,
    },
    controller.deleteMake,
  );
  r.post(
    '/makes/:id/logo',
    {
      summary: 'Upload the make logo',
      params: idParam,
      multipart: { field: 'image' },
      guard: write,
    },
    ...uploadImage('image'),
    controller.setMakeLogo,
  );
  r.delete(
    '/makes/:id/logo',
    { summary: 'Remove the make logo', params: idParam, guard: write },
    controller.removeMakeLogo,
  );
  r.get(
    '/makes/:id/models',
    { summary: 'Models of a make, with usage counts', params: idParam, guard: read },
    controller.adminModels,
  );
  r.post(
    '/makes/:id/models',
    { summary: 'Add a model', params: idParam, body: createModelBody, status: 201, guard: write },
    controller.createModel,
  );
  r.patch(
    '/models/:id',
    { summary: 'Rename a model', params: idParam, body: updateModelBody, guard: write },
    controller.updateModel,
  );
  r.delete(
    '/models/:id',
    {
      summary: 'Delete a model',
      description: 'Blocked (409) while any product lists it as a fit.',
      params: idParam,
      status: 204,
      guard: write,
    },
    controller.deleteModel,
  );
  return r;
}
