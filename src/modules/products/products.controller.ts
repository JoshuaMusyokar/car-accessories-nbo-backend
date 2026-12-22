import type { Request, Response } from 'express';
import { ROLES } from '../../config/roles.ts';
import type { UserRole } from '../../generated/prisma/enums.ts';
import { currentUser, requestContext } from '../../middleware/auth.ts';
import { forbidden } from '../../utils/api-error.ts';
import { routeParam } from '../../utils/async-handler.ts';
import { created, noContent, ok, paginated } from '../../utils/response.ts';
import type {
  AdminProductsQuery,
  BulkProductsBody,
  CreateProductBody,
  DeleteProductQuery,
  PublicProductsQuery,
  SuggestQuery,
  UpdateProductBody,
} from './products.schema.ts';
import * as service from './products.service.ts';

// ─── Storefront ──────────────────────────────────────────────────────────────

export async function publicList(req: Request, res: Response) {
  const { items, meta } = await service.publicList(req.query as unknown as PublicProductsQuery);
  return paginated(res, items, meta);
}

export async function suggest(req: Request, res: Response) {
  return ok(res, await service.suggest((req.query as unknown as SuggestQuery).q));
}

export async function publicDetail(req: Request, res: Response) {
  return ok(res, await service.publicDetail(routeParam(req, 'slug')));
}

export async function related(req: Request, res: Response) {
  return ok(res, await service.related(routeParam(req, 'slug')));
}

export async function recordView(req: Request, res: Response) {
  await service.recordView(routeParam(req, 'slug'), req.ip);
  return noContent(res);
}

// ─── Admin ───────────────────────────────────────────────────────────────────

export async function adminList(req: Request, res: Response) {
  const { items, meta } = await service.adminList(req.query as unknown as AdminProductsQuery);
  return paginated(res, items, meta);
}

export async function lowStock(req: Request, res: Response) {
  const { items, meta } = await service.lowStock(
    req.query as unknown as { page: number; limit: number },
  );
  return paginated(res, items, meta);
}

export async function adminGet(req: Request, res: Response) {
  return ok(res, await service.adminGet(routeParam(req, 'id')));
}

export async function create(req: Request, res: Response) {
  return created(
    res,
    await service.createProduct(req.body as CreateProductBody, requestContext(req)),
  );
}

export async function update(req: Request, res: Response) {
  return ok(
    res,
    await service.updateProduct(
      routeParam(req, 'id'),
      req.body as UpdateProductBody,
      requestContext(req),
    ),
  );
}

export async function remove(req: Request, res: Response) {
  const query = req.query as unknown as DeleteProductQuery;
  // Permanent deletion is for Admin and Super Admin; inventory managers archive.
  if (query.hard && !(ROLES.management as readonly UserRole[]).includes(currentUser(req).role)) {
    throw forbidden('Only an Admin can delete products permanently. Archive it instead.');
  }
  await service.deleteProduct(routeParam(req, 'id'), query, requestContext(req));
  return noContent(res);
}

export async function duplicate(req: Request, res: Response) {
  return created(res, await service.duplicateProduct(routeParam(req, 'id'), requestContext(req)));
}

export async function bulk(req: Request, res: Response) {
  return ok(res, await service.bulkUpdate(req.body as BulkProductsBody, requestContext(req)));
}
