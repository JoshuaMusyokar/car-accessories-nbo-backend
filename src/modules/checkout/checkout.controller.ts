import type { Request, Response } from 'express';
import { CART, CHECKOUT } from '../../config/constants.ts';
import { requestContext } from '../../middleware/auth.ts';
import { badRequest } from '../../utils/api-error.ts';
import { created, ok } from '../../utils/response.ts';
import type { CartOwner } from '../cart/cart.service.ts';
import type { PlaceOrderBody, QuoteBody } from './checkout.schema.ts';
import * as service from './checkout.service.ts';

function owner(req: Request): CartOwner {
  return { userId: req.user?.id ?? null, guestToken: req.get(CART.tokenHeader)?.trim() || null };
}

function idempotencyKey(req: Request): string {
  const key = req.get(CHECKOUT.idempotencyHeader)?.trim();
  if (!key || !CHECKOUT.idempotencyKeyPattern.test(key)) {
    throw badRequest('Send an Idempotency-Key header (16–100 letters, digits, - or _)', [
      { path: 'Idempotency-Key', message: 'Generate one per order attempt, e.g. a UUID' },
    ]);
  }
  return key;
}

export async function options(_req: Request, res: Response) {
  return ok(res, await service.checkoutOptions());
}

export async function quote(req: Request, res: Response) {
  return ok(res, await service.quote(owner(req), req.body as QuoteBody));
}

export async function place(req: Request, res: Response) {
  const key = idempotencyKey(req);
  const { order, replayed } = await service.placeOrder(
    owner(req),
    req.body as PlaceOrderBody,
    key,
    requestContext(req),
  );
  return replayed ? ok(res, order) : created(res, order);
}
