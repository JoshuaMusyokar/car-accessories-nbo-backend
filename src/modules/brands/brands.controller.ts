import type { Request, Response } from 'express';
import { requestContext } from '../../middleware/auth.ts';
import { uploadedFiles } from '../../middleware/upload.ts';
import { routeParam } from '../../utils/async-handler.ts';
import { created, noContent, ok } from '../../utils/response.ts';
import type {
  AdminBrandsQuery,
  CreateBrandBody,
  PublicBrandsQuery,
  UpdateBrandBody,
} from './brands.schema.ts';
import * as service from './brands.service.ts';

export async function publicList(req: Request, res: Response) {
  return ok(res, await service.publicList(req.query as unknown as PublicBrandsQuery));
}

export async function publicDetail(req: Request, res: Response) {
  return ok(res, await service.publicDetail(routeParam(req, 'slug')));
}

export async function adminList(req: Request, res: Response) {
  return ok(res, await service.adminList(req.query as unknown as AdminBrandsQuery));
}

export async function adminGet(req: Request, res: Response) {
  return ok(res, await service.adminGet(routeParam(req, 'id')));
}

export async function create(req: Request, res: Response) {
  return created(res, await service.createBrand(req.body as CreateBrandBody, requestContext(req)));
}

export async function update(req: Request, res: Response) {
  return ok(
    res,
    await service.updateBrand(
      routeParam(req, 'id'),
      req.body as UpdateBrandBody,
      requestContext(req),
    ),
  );
}

export async function remove(req: Request, res: Response) {
  await service.deleteBrand(routeParam(req, 'id'), requestContext(req));
  return noContent(res);
}

export async function setLogo(req: Request, res: Response) {
  const [file] = uploadedFiles(req);
  return ok(
    res,
    await service.setBrandLogo(routeParam(req, 'id'), file!.buffer, requestContext(req)),
  );
}

export async function removeLogo(req: Request, res: Response) {
  return ok(res, await service.removeBrandLogo(routeParam(req, 'id'), requestContext(req)));
}
