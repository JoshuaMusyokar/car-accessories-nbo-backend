import { Router, type RequestHandler } from 'express';
import { API_PREFIX } from '../config/constants.ts';
import { validate } from '../middleware/validate.ts';
import { registerRoute, type HttpMethod, type RouteDoc } from './openapi.ts';

/**
 * Route docs plus middleware that runs before validation: `limit` (rate
 * limiters, first, so malformed requests count too), then `guard` (401/403 before 400).
 */
export type RouteOptions = RouteDoc & {
  guard?: RequestHandler;
  limit?: RequestHandler | RequestHandler[];
};

type RouteAdder = (path: string, doc: RouteOptions, ...handlers: RequestHandler[]) => void;

export interface ApiRouter {
  /** Mount path under /api/v1, e.g. "/products" or "/admin/products". */
  path: string;
  router: Router;
  get: RouteAdder;
  post: RouteAdder;
  put: RouteAdder;
  patch: RouteAdder;
  delete: RouteAdder;
}

/**
 * A module router whose routes are validated with their Zod schemas and
 * registered in the OpenAPI document with the same schemas: one source of truth.
 *
 *   const r = createApiRouter({ path: '/admin/products', tag: 'Admin: Products', secured: true });
 *   r.get('/:id', { summary: 'Get a product', params: idParam }, handler);
 */
export function createApiRouter(opts: { path: string; tag: string; secured?: boolean }): ApiRouter {
  // mergeParams: nested routers (e.g. /admin/products/:id/images) can read the parent's params.
  const router = Router({ mergeParams: true });
  const secured = opts.secured ?? opts.path.startsWith('/admin');
  const base = `${API_PREFIX}${opts.path === '/' ? '' : opts.path}`;

  const add =
    (method: HttpMethod): RouteAdder =>
    (path, doc, ...handlers) => {
      registerRoute(method, `${base}${path === '/' ? '' : path}`, opts.tag, secured, doc);
      const { limit, guard } = doc;
      const middleware: RequestHandler[] = [...(limit ? [limit].flat() : [])];
      if (guard) middleware.push(guard);
      if (doc.params || doc.query || doc.body) {
        middleware.push(validate({ params: doc.params, query: doc.query, body: doc.body }));
      }
      router[method](path, ...middleware, ...handlers);
    };

  return {
    path: opts.path,
    router,
    get: add('get'),
    post: add('post'),
    put: add('put'),
    patch: add('patch'),
    delete: add('delete'),
  };
}
