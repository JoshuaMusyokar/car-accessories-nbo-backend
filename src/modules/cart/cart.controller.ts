import type { Request, Response } from 'express';
import { CART } from '../../config/constants.ts';
import { routeParam } from '../../utils/async-handler.ts';
import { ok } from '../../utils/response.ts';
import type { AddItemBody, ApplyCouponBody, SetQuantityBody } from './cart.schema.ts';
import * as service from './cart.service.ts';

function owner(req: Request): service.CartOwner {
  return { userId: req.user?.id ?? null, guestToken: req.get(CART.tokenHeader)?.trim() || null };
}

export async function get(req: Request, res: Response) {
  return ok(res, await service.getCart(owner(req)));
}

export async function addItem(req: Request, res: Response) {
  return ok(res, await service.addItem(owner(req), req.body as AddItemBody));
}

export async function setQuantity(req: Request, res: Response) {
  return ok(
    res,
    await service.setQuantity(
      owner(req),
      routeParam(req, 'productId'),
      req.body as SetQuantityBody,
    ),
  );
}

export async function removeItem(req: Request, res: Response) {
  return ok(res, await service.removeItem(owner(req), routeParam(req, 'productId')));
}

export async function clear(req: Request, res: Response) {
  return ok(res, await service.clearCart(owner(req)));
}

export async function applyCoupon(req: Request, res: Response) {
  return ok(res, await service.applyCoupon(owner(req), req.body as ApplyCouponBody));
}

export async function removeCoupon(req: Request, res: Response) {
  return ok(res, await service.removeCoupon(owner(req)));
}
