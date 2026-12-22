import type { Request, Response } from 'express';
import { requestContext } from '../../middleware/auth.ts';
import { uploadedFiles } from '../../middleware/upload.ts';
import { routeParam } from '../../utils/async-handler.ts';
import { created, noContent, ok } from '../../utils/response.ts';
import type {
  CreateMakeBody,
  CreateModelBody,
  MakesQuery,
  UpdateMakeBody,
  UpdateModelBody,
} from './vehicles.schema.ts';
import * as service from './vehicles.service.ts';

export async function publicMakes(req: Request, res: Response) {
  return ok(res, await service.publicMakes(req.query as unknown as MakesQuery));
}

export async function publicModels(req: Request, res: Response) {
  return ok(res, await service.publicModels(routeParam(req, 'slug')));
}

export async function adminMakes(_req: Request, res: Response) {
  return ok(res, await service.adminMakes());
}

export async function adminMake(req: Request, res: Response) {
  return ok(res, await service.adminMake(routeParam(req, 'id')));
}

export async function createMake(req: Request, res: Response) {
  return created(res, await service.createMake(req.body as CreateMakeBody, requestContext(req)));
}

export async function updateMake(req: Request, res: Response) {
  return ok(
    res,
    await service.updateMake(
      routeParam(req, 'id'),
      req.body as UpdateMakeBody,
      requestContext(req),
    ),
  );
}

export async function deleteMake(req: Request, res: Response) {
  await service.deleteMake(routeParam(req, 'id'), requestContext(req));
  return noContent(res);
}

export async function setMakeLogo(req: Request, res: Response) {
  const [file] = uploadedFiles(req);
  return ok(
    res,
    await service.setMakeLogo(routeParam(req, 'id'), file!.buffer, requestContext(req)),
  );
}

export async function removeMakeLogo(req: Request, res: Response) {
  return ok(res, await service.removeMakeLogo(routeParam(req, 'id'), requestContext(req)));
}

export async function adminModels(req: Request, res: Response) {
  return ok(res, await service.adminModels(routeParam(req, 'id')));
}

export async function createModel(req: Request, res: Response) {
  return created(
    res,
    await service.createModel(
      routeParam(req, 'id'),
      req.body as CreateModelBody,
      requestContext(req),
    ),
  );
}

export async function updateModel(req: Request, res: Response) {
  return ok(
    res,
    await service.updateModel(
      routeParam(req, 'id'),
      req.body as UpdateModelBody,
      requestContext(req),
    ),
  );
}

export async function deleteModel(req: Request, res: Response) {
  await service.deleteModel(routeParam(req, 'id'), requestContext(req));
  return noContent(res);
}
