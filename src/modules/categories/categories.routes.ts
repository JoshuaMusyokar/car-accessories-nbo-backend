import { ROLES } from '../../config/roles.ts';
import { createApiRouter, type ApiRouter } from '../../lib/api-router.ts';
import { requireStaff } from '../../middleware/auth.ts';
import { publicCache } from '../../middleware/cache.ts';
import { uploadImage } from '../../middleware/upload.ts';
import { idParam, slugParam } from '../../utils/zod.ts';
import * as controller from './categories.controller.ts';
import {
  createCategoryBody,
  deleteCategoryQuery,
  reorderCategoriesBody,
  updateCategoryBody,
} from './categories.schema.ts';

/** /api/v1/categories: the storefront's category menu and category pages. */
export function categoriesRoutes(): ApiRouter {
  const r = createApiRouter({ path: '/categories', tag: 'Categories' });
  r.router.use(publicCache);
  r.get(
    '/',
    {
      summary: 'Category tree',
      description:
        'Active categories with their subcategories and active product counts (a parent includes its subcategories).',
    },
    controller.publicTree,
  );
  r.get(
    '/:slug',
    { summary: 'A category with its breadcrumb and subcategories', params: slugParam },
    controller.publicDetail,
  );
  return r;
}

/** /api/v1/admin/categories. Any staff member can read; catalogue roles can change. */
export function adminCategoriesRoutes(): ApiRouter {
  const r = createApiRouter({ path: '/admin/categories', tag: 'Admin: Categories' });
  const read = requireStaff(ROLES.staff);
  const write = requireStaff(ROLES.catalog);

  r.get(
    '/',
    { summary: 'Full category tree, including inactive, with product counts', guard: read },
    controller.adminTree,
  );
  r.get('/:id', { summary: 'A category', params: idParam, guard: read }, controller.adminGet);
  r.post(
    '/',
    {
      summary: 'Create a category',
      description: 'Slug is generated from the name when omitted. At most 3 levels deep.',
      body: createCategoryBody,
      status: 201,
      guard: write,
    },
    controller.create,
  );
  r.patch(
    '/reorder',
    {
      summary: 'Reorder the subcategories of one parent',
      body: reorderCategoriesBody,
      guard: write,
    },
    controller.reorder,
  );
  r.patch(
    '/:id',
    {
      summary: 'Update a category',
      description: 'Moving it under another parent is checked for loops and depth.',
      params: idParam,
      body: updateCategoryBody,
      guard: write,
    },
    controller.update,
  );
  r.delete(
    '/:id',
    {
      summary: 'Delete an empty category',
      description:
        'Blocked (409) while it has subcategories, or products unless `reassignTo` names a category to move them to.',
      params: idParam,
      query: deleteCategoryQuery,
      status: 204,
      guard: write,
    },
    controller.remove,
  );
  r.post(
    '/:id/image',
    {
      summary: 'Upload the category image',
      description: 'JPG, PNG or WebP up to 5 MB; stored as WebP at 1600/800/400 px.',
      params: idParam,
      multipart: { field: 'image' },
      guard: write,
    },
    ...uploadImage('image'),
    controller.setImage,
  );
  r.delete(
    '/:id/image',
    { summary: 'Remove the category image', params: idParam, guard: write },
    controller.removeImage,
  );
  return r;
}
