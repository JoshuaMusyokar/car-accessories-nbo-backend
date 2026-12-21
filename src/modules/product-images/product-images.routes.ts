import { IMAGES } from '../../config/constants.ts';
import { ROLES } from '../../config/roles.ts';
import { createApiRouter, type ApiRouter } from '../../lib/api-router.ts';
import { requireStaff } from '../../middleware/auth.ts';
import { uploadImages } from '../../middleware/upload.ts';
import * as controller from './product-images.controller.ts';
import {
  imageParams,
  productParam,
  reorderImagesBody,
  updateImageBody,
} from './product-images.schema.ts';

/** /api/v1/admin/products/:id/images. Every write returns the product's images in order. */
export function productImagesRoutes(): ApiRouter {
  const r = createApiRouter({ path: '/admin/products/:id/images', tag: 'Admin: Product images' });
  const read = requireStaff(ROLES.staff);
  const write = requireStaff(ROLES.catalog);

  r.get('/', { summary: "A product's images", params: productParam, guard: read }, controller.list);
  r.post(
    '/',
    {
      summary: 'Upload images',
      description: `Up to ${IMAGES.maxFilesPerRequest} files per request and ${IMAGES.maxPerProduct} per product; JPG, PNG or WebP up to 5 MB each. Stored as WebP at 1600, 800 and 400 px. The first image becomes the main image.`,
      params: productParam,
      multipart: { field: 'images', multiple: true },
      status: 201,
      guard: write,
    },
    ...uploadImages('images'),
    controller.upload,
  );
  r.patch(
    '/reorder',
    { summary: 'Reorder images', params: productParam, body: reorderImagesBody, guard: write },
    controller.reorder,
  );
  r.patch(
    '/:imageId',
    { summary: 'Edit alt text', params: imageParams, body: updateImageBody, guard: write },
    controller.update,
  );
  r.patch(
    '/:imageId/primary',
    { summary: 'Make this the main image', params: imageParams, guard: write },
    controller.setPrimary,
  );
  r.delete(
    '/:imageId',
    {
      summary: 'Delete an image',
      description: 'If it was the main image, the next image becomes the main one.',
      params: imageParams,
      guard: write,
    },
    controller.remove,
  );
  return r;
}
