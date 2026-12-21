import { createApiRouter, type ApiRouter } from '../../lib/api-router.ts';
import { publicCache } from '../../middleware/cache.ts';
import * as controller from './home.controller.ts';

/** /api/v1/home: the storefront home page in one cacheable request. */
export function homeRoutes(): ApiRouter {
  const r = createApiRouter({ path: '/home', tag: 'Store' });
  r.router.use(publicCache);
  r.get(
    '/',
    {
      summary: 'Home page: banners, featured categories, product rails, featured brands, trust bar',
      description:
        'Rails hold up to 8 in-stock products: featured, best sellers, new arrivals, on sale.',
    },
    controller.get,
  );
  return r;
}
