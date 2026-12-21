import { Router } from 'express';
import type { ApiRouter } from '../lib/api-router.ts';
import { noStore } from '../middleware/cache.ts';
import type { Limiters } from '../middleware/rate-limit.ts';
import { adminAuthRoutes, authRoutes } from '../modules/auth/auth.routes.ts';
import { addressesRoutes } from '../modules/addresses/addresses.routes.ts';
import { cartRoutes } from '../modules/cart/cart.routes.ts';
import { checkoutRoutes } from '../modules/checkout/checkout.routes.ts';
import { couponsRoutes } from '../modules/coupons/coupons.routes.ts';
import { wishlistRoutes } from '../modules/wishlist/wishlist.routes.ts';
import { adminBrandsRoutes, brandsRoutes } from '../modules/brands/brands.routes.ts';
import {
  adminCategoriesRoutes,
  categoriesRoutes,
} from '../modules/categories/categories.routes.ts';
import {
  adminDeliveriesRoutes,
  adminZonesRoutes,
  deliveryRoutes,
} from '../modules/delivery/delivery.routes.ts';
import { adminOrdersRoutes, ordersRoutes } from '../modules/orders/orders.routes.ts';
import { inventoryRoutes } from '../modules/inventory/inventory.routes.ts';
import { productImagesRoutes } from '../modules/product-images/product-images.routes.ts';
import { adminProductsRoutes, productsRoutes } from '../modules/products/products.routes.ts';
import { adminSettingsRoutes, settingsRoutes } from '../modules/settings/settings.routes.ts';
import { adminBannersRoutes } from '../modules/banners/banners.routes.ts';
import { homeRoutes } from '../modules/home/home.routes.ts';
import {
  adminNotificationsRoutes,
  notificationsRoutes,
} from '../modules/notifications/notifications.routes.ts';
import { adminCustomersRoutes } from '../modules/customers/customers.routes.ts';
import { auditRoutes } from '../modules/audit/audit.routes.ts';
import { reportsRoutes } from '../modules/reports/reports.routes.ts';
import {
  adminReviewsRoutes,
  productReviewsRoutes,
  reviewsRoutes,
} from '../modules/reviews/reviews.routes.ts';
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
    // Checkout and orders.
    addressesRoutes(),
    checkoutRoutes(limiters),
    ordersRoutes(limiters),
    adminOrdersRoutes(),
    // Delivery.
    deliveryRoutes(),
    adminZonesRoutes(),
    adminDeliveriesRoutes(),
    // Store administration.
    settingsRoutes(),
    adminSettingsRoutes(),
    homeRoutes(),
    adminBannersRoutes(),
    notificationsRoutes(),
    adminNotificationsRoutes(),
    productReviewsRoutes(),
    reviewsRoutes(limiters),
    adminReviewsRoutes(),
    adminCustomersRoutes(),
    reportsRoutes(),
    auditRoutes(),
  ];
  for (const m of modules) router.use(m.path, m.router);

  return router;
}
