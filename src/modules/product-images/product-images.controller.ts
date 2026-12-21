import type { Request, Response } from 'express';
import { requestContext } from '../../middleware/auth.ts';
import { uploadedFiles } from '../../middleware/upload.ts';
import { routeParam } from '../../utils/async-handler.ts';
import { created, ok } from '../../utils/response.ts';
import type { ReorderImagesBody, UpdateImageBody } from './product-images.schema.ts';
import * as service from './product-images.service.ts';

const productId = (req: Request) => routeParam(req, 'id');
const imageId = (req: Request) => routeParam(req, 'imageId');

export async function list(req: Request, res: Response) {
  return ok(res, await service.listImages(productId(req)));
}

export async function upload(req: Request, res: Response) {
  const buffers = uploadedFiles(req).map((f) => f.buffer);
  return created(res, await service.uploadImages(productId(req), buffers, requestContext(req)));
}

export async function update(req: Request, res: Response) {
  return ok(
    res,
    await service.updateImage(
      productId(req),
      imageId(req),
      req.body as UpdateImageBody,
      requestContext(req),
    ),
  );
}

export async function setPrimary(req: Request, res: Response) {
  return ok(res, await service.setPrimary(productId(req), imageId(req), requestContext(req)));
}

export async function reorder(req: Request, res: Response) {
  return ok(
    res,
    await service.reorderImages(productId(req), req.body as ReorderImagesBody, requestContext(req)),
  );
}

export async function remove(req: Request, res: Response) {
  return ok(res, await service.removeImage(productId(req), imageId(req), requestContext(req)));
}
