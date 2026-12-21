import type { Request, Response } from 'express';
import { requestContext } from '../../middleware/auth.ts';
import { uploadedFiles } from '../../middleware/upload.ts';
import { routeParam } from '../../utils/async-handler.ts';
import { created, noContent, ok } from '../../utils/response.ts';
import type {
  CreateCategoryBody,
  DeleteCategoryQuery,
  ReorderCategoriesBody,
  UpdateCategoryBody,
} from './categories.schema.ts';
import * as service from './categories.service.ts';

export async function publicTree(_req: Request, res: Response) {
  return ok(res, await service.publicTree());
}

export async function publicDetail(req: Request, res: Response) {
  return ok(res, await service.publicDetail(routeParam(req, 'slug')));
}

export async function adminTree(_req: Request, res: Response) {
  return ok(res, await service.adminTree());
}

export async function adminGet(req: Request, res: Response) {
  return ok(res, await service.adminGet(routeParam(req, 'id')));
}

export async function create(req: Request, res: Response) {
  return created(
    res,
    await service.createCategory(req.body as CreateCategoryBody, requestContext(req)),
  );
}

export async function update(req: Request, res: Response) {
  return ok(
    res,
    await service.updateCategory(
      routeParam(req, 'id'),
      req.body as UpdateCategoryBody,
      requestContext(req),
    ),
  );
}

export async function reorder(req: Request, res: Response) {
  return ok(
    res,
    await service.reorderCategories(req.body as ReorderCategoriesBody, requestContext(req)),
  );
}

export async function remove(req: Request, res: Response) {
  await service.deleteCategory(
    routeParam(req, 'id'),
    req.query as unknown as DeleteCategoryQuery,
    requestContext(req),
  );
  return noContent(res);
}

export async function setImage(req: Request, res: Response) {
  const [file] = uploadedFiles(req);
  return ok(
    res,
    await service.setCategoryImage(routeParam(req, 'id'), file!.buffer, requestContext(req)),
  );
}

export async function removeImage(req: Request, res: Response) {
  return ok(res, await service.removeCategoryImage(routeParam(req, 'id'), requestContext(req)));
}
