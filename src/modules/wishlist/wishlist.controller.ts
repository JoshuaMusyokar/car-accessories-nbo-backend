import type { Request, Response } from 'express';
import { currentUser } from '../../middleware/auth.ts';
import { routeParam } from '../../utils/async-handler.ts';
import { ok } from '../../utils/response.ts';
import type { MergeWishlistBody } from './wishlist.schema.ts';
import * as service from './wishlist.service.ts';

const userId = (req: Request) => currentUser(req).id;

export async function list(req: Request, res: Response) {
  return ok(res, await service.listWishlist(userId(req)));
}

export async function ids(req: Request, res: Response) {
  return ok(res, await service.wishlistIds(userId(req)));
}

export async function add(req: Request, res: Response) {
  return ok(res, await service.addToWishlist(userId(req), routeParam(req, 'productId')));
}

export async function remove(req: Request, res: Response) {
  return ok(res, await service.removeFromWishlist(userId(req), routeParam(req, 'productId')));
}

export async function merge(req: Request, res: Response) {
  return ok(
    res,
    await service.mergeWishlist(userId(req), (req.body as MergeWishlistBody).productIds),
  );
}
