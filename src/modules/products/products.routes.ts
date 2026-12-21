import { ROLES } from '../../config/roles.ts';
import { createApiRouter, type ApiRouter } from '../../lib/api-router.ts';
import { requireStaff } from '../../middleware/auth.ts';
import { publicCache } from '../../middleware/cache.ts';
import { idParam, slugParam } from '../../utils/zod.ts';
import * as controller from './products.controller.ts';
import {
  adminProductsQuery,
  bulkProductsBody,
  createProductBody,
  deleteProductQuery,
  lowStockQuery,
  publicProductsQuery,
  suggestQuery,
  updateProductBody,
} from './products.schema.ts';

/** /api/v1/products: the storefront catalogue. Only ACTIVE products in visible categories. */
export function productsRoutes(): ApiRouter {
  const r = createApiRouter({ path: '/products', tag: 'Products' });
  r.router.use(publicCache);
  r.get(
    '/',
    {
      summary: 'Search and filter products (cards)',
      description:
        'Lean card payloads for phones. Filters combine (AND). `make`/`model`/`year` match products that fit the vehicle, plus universal products. Prices filter and sort on the price customers pay now.',
      query: publicProductsQuery,
    },
    controller.publicList,
  );
  r.get(
    '/suggest',
    { summary: 'Search-as-you-type: up to 8 products and 4 categories', query: suggestQuery },
    controller.suggest,
  );
  r.get(
    '/:slug',
    { summary: 'Product page: images, specs, fitment, pricing', params: slugParam },
    controller.publicDetail,
  );
  r.get(
    '/:slug/related',
    { summary: 'Up to 8 related products', params: slugParam },
    controller.related,
  );
  r.post(
    '/:slug/view',
    {
      summary: 'Count a product view',
      description:
        'Fire-and-forget from the product page; counted once per visitor per 30 minutes.',
      params: slugParam,
      status: 204,
    },
    controller.recordView,
  );
  return r;
}

/** /api/v1/admin/products. Any staff member can read; catalogue roles can change. */
export function adminProductsRoutes(): ApiRouter {
  const r = createApiRouter({ path: '/admin/products', tag: 'Admin: Products' });
  const read = requireStaff(ROLES.staff);
  const write = requireStaff(ROLES.catalog);

  r.get(
    '/',
    {
      summary: 'List products (any status) with filters',
      description: 'Defaults to every status except ARCHIVED; sorted by last update.',
      query: adminProductsQuery,
      guard: read,
    },
    controller.adminList,
  );
  r.get(
    '/low-stock',
    {
      summary: 'Products at or below their low-stock level, emptiest first',
      query: lowStockQuery,
      guard: read,
    },
    controller.lowStock,
  );
  r.patch(
    '/bulk',
    {
      summary: 'Apply one action to many products',
      description:
        'Actions: activate, deactivate, draft, archive, feature, unfeature, markBestSeller, unmarkBestSeller, clearDiscount, setCategory, setBrand, applyDiscount (percent off, rounded to whole shillings). All or nothing.',
      body: bulkProductsBody,
      guard: write,
    },
    controller.bulk,
  );
  r.get(
    '/:id',
    { summary: 'A product (full admin view)', params: idParam, guard: read },
    controller.adminGet,
  );
  r.post(
    '/',
    {
      summary: 'Create a product',
      description:
        'Starts as DRAFT unless `status` is given. Opening `stockQuantity` is recorded in the stock ledger.',
      body: createProductBody,
      status: 201,
      guard: write,
    },
    controller.create,
  );
  r.patch(
    '/:id',
    {
      summary: 'Update a product',
      description:
        'Partial update. `fitments` replaces the list. Stock is changed through /admin/inventory/adjustments.',
      params: idParam,
      body: updateProductBody,
      guard: write,
    },
    controller.update,
  );
  r.delete(
    '/:id',
    {
      summary: 'Archive a product (or delete it permanently with hard=true)',
      description:
        'Permanent deletion needs Admin or Super Admin and is refused (409) for products that have been ordered.',
      params: idParam,
      query: deleteProductQuery,
      status: 204,
      guard: write,
    },
    controller.remove,
  );
  r.post(
    '/:id/duplicate',
    {
      summary: 'Copy a product as a new draft',
      description:
        'New SKU (-COPY) and slug, no stock, images and fitments copied. Handy for colour/size variants.',
      params: idParam,
      status: 201,
      guard: write,
    },
    controller.duplicate,
  );
  return r;
}
