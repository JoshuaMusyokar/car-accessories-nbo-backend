import { Router } from 'express';
import type { ApiRouter } from '../lib/api-router.ts';
import { noStore } from '../middleware/cache.ts';
import type { Limiters } from '../middleware/rate-limit.ts';
import { adminAuthRoutes, authRoutes } from '../modules/auth/auth.routes.ts';
import { cartRoutes } from '../modules/cart/cart.routes.ts';
import { couponsRoutes } from '../modules/coupons/coupons.routes.ts';
import { wishlistRoutes } from '../modules/wishlist/wishlist.routes.ts';
import { adminBrandsRoutes, brandsRoutes } from '../modules/brands/brands.routes.ts';
import {
  adminCategoriesRoutes,
  categoriesRoutes,
} from '../modules/categories/categories.routes.ts';
import { inventoryRoutes } from '../modules/inventory/inventory.routes.ts';
import { productImagesRoutes } from '../modules/product-images/product-images.routes.ts';
import { adminProductsRoutes, productsRoutes } from '../modules/products/products.routes.ts';
import { systemRoutes } from '../modules/system/system.routes.ts';
import { usersRoutes } from '../modules/users/users.routes.ts';
import { adminVehiclesRoutes, vehiclesRoutes } from '../modules/vehicles/vehicles.routes.ts';

/**
 * Mounted at /api/v1. Every module contributes ApiRouters; each is mounted at
 * its own path. Responses default to `no-store`; catalogue routes opt in to
 * public caching themselves.
 */
export function apiRoutes(limiters: Limiters): Router {
  const router = Router();
  router.use(limiters.global, noStore);

  const modules: ApiRouter[] = [
    systemRoutes(),
    authRoutes(limiters),
    adminAuthRoutes(limiters),
    usersRoutes(),
    // Catalogue: storefront reads, then admin management.
    categoriesRoutes(),
    brandsRoutes(),
    vehiclesRoutes(),
    productsRoutes(),
    adminCategoriesRoutes(),
    adminBrandsRoutes(),
    adminVehiclesRoutes(),
    adminProductsRoutes(),
    productImagesRoutes(),
    inventoryRoutes(),
    // Shopping.
    cartRoutes(limiters),
    wishlistRoutes(),
    couponsRoutes(),
  ];
  for (const m of modules) router.use(m.path, m.router);

  return router;
}
