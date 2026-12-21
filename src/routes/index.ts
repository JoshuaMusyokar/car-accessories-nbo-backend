import { Router } from 'express';
import type { ApiRouter } from '../lib/api-router.ts';
import { noStore } from '../middleware/cache.ts';
import type { Limiters } from '../middleware/rate-limit.ts';
import { adminAuthRoutes, authRoutes } from '../modules/auth/auth.routes.ts';
import { systemRoutes } from '../modules/system/system.routes.ts';
import { usersRoutes } from '../modules/users/users.routes.ts';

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
  ];
  for (const m of modules) router.use(m.path, m.router);

  return router;
}
