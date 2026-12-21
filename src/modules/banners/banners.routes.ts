import { ROLES } from '../../config/roles.ts';
import { createApiRouter, type ApiRouter } from '../../lib/api-router.ts';
import { requireStaff } from '../../middleware/auth.ts';
import { uploadImage } from '../../middleware/upload.ts';
import { idParam } from '../../utils/zod.ts';
import * as controller from './banners.controller.ts';
import {
  createBannerBody,
  imageVariantQuery,
  listBannersQuery,
  reorderBannersBody,
  updateBannerBody,
} from './banners.schema.ts';

/** /api/v1/admin/banners: home page banners. All staff read; Super Admin and Admin change. */
export function adminBannersRoutes(): ApiRouter {
  const r = createApiRouter({ path: '/admin/banners', tag: 'Admin: Banners' });
  const read = requireStaff(ROLES.staff);
  const write = requireStaff(ROLES.management);

  r.get(
    '/',
    { summary: 'All banners (with `isLive`)', query: listBannersQuery, guard: read },
    controller.list,
  );
  r.patch(
    '/reorder',
    {
      summary: 'Order the banners of one placement (send every id)',
      body: reorderBannersBody,
      guard: write,
    },
    controller.reorder,
  );
  r.get('/:id', { summary: 'A banner', params: idParam, guard: read }, controller.get);
  r.post(
    '/',
    {
      summary: 'Create a banner',
      description:
        'HERO banners form the home slider; PROMO banners are the smaller tiles. `ctaLink` is a storefront path or an https link.',
      body: createBannerBody,
      status: 201,
      guard: write,
    },
    controller.create,
  );
  r.patch(
    '/:id',
    { summary: 'Update a banner', params: idParam, body: updateBannerBody, guard: write },
    controller.update,
  );
  r.delete(
    '/:id',
    { summary: 'Delete a banner and its images', params: idParam, status: 204, guard: write },
    controller.remove,
  );
  r.post(
    '/:id/image',
    {
      summary: 'Upload the banner image',
      description:
        '`variant=mobile` for an optional portrait image for phones (wide images: about 1600×600; portrait: 800×1000).',
      params: idParam,
      query: imageVariantQuery,
      multipart: { field: 'image' },
      guard: write,
    },
    ...uploadImage('image'),
    controller.setImage,
  );
  r.delete(
    '/:id/image',
    { summary: 'Remove a banner image', params: idParam, query: imageVariantQuery, guard: write },
    controller.removeImage,
  );
  return r;
}
