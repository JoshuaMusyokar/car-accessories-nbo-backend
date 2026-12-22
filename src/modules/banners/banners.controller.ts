import type { Request, Response } from 'express';
import { requestContext } from '../../middleware/auth.ts';
import { uploadedFiles } from '../../middleware/upload.ts';
import { routeParam } from '../../utils/async-handler.ts';
import { created, noContent, ok } from '../../utils/response.ts';
import type {
  CreateBannerBody,
  ImageVariantQuery,
  ListBannersQuery,
  ReorderBannersBody,
  UpdateBannerBody,
} from './banners.schema.ts';
import * as service from './banners.service.ts';

const id = (req: Request) => routeParam(req, 'id');
const variant = (req: Request) => req.query as unknown as ImageVariantQuery;

export async function list(req: Request, res: Response) {
  return ok(res, await service.listBanners(req.query as unknown as ListBannersQuery));
}

export async function get(req: Request, res: Response) {
  return ok(res, await service.getBanner(id(req)));
}

export async function create(req: Request, res: Response) {
  return created(
    res,
    await service.createBanner(req.body as CreateBannerBody, requestContext(req)),
  );
}

export async function update(req: Request, res: Response) {
  return ok(
    res,
    await service.updateBanner(id(req), req.body as UpdateBannerBody, requestContext(req)),
  );
}

export async function reorder(req: Request, res: Response) {
  return ok(res, await service.reorderBanners(req.body as ReorderBannersBody, requestContext(req)));
}

export async function remove(req: Request, res: Response) {
  await service.deleteBanner(id(req), requestContext(req));
  return noContent(res);
}

export async function setImage(req: Request, res: Response) {
  const [file] = uploadedFiles(req);
  return ok(
    res,
    await service.setBannerImage(id(req), variant(req), file!.buffer, requestContext(req)),
  );
}

export async function removeImage(req: Request, res: Response) {
  return ok(res, await service.removeBannerImage(id(req), variant(req), requestContext(req)));
}
