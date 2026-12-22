import type { Request, Response } from 'express';
import { requestContext } from '../../middleware/auth.ts';
import { routeParam } from '../../utils/async-handler.ts';
import { created, noContent, ok, paginated } from '../../utils/response.ts';
import type { CreateCouponBody, ListCouponsQuery, UpdateCouponBody } from './coupons.schema.ts';
import * as service from './coupons.service.ts';

export async function list(req: Request, res: Response) {
  const { items, meta } = await service.listCoupons(req.query as unknown as ListCouponsQuery);
  return paginated(res, items, meta);
}

export async function get(req: Request, res: Response) {
  return ok(res, await service.adminGet(routeParam(req, 'id')));
}

export async function create(req: Request, res: Response) {
  return created(
    res,
    await service.createCoupon(req.body as CreateCouponBody, requestContext(req)),
  );
}

export async function update(req: Request, res: Response) {
  return ok(
    res,
    await service.updateCoupon(
      routeParam(req, 'id'),
      req.body as UpdateCouponBody,
      requestContext(req),
    ),
  );
}

export async function remove(req: Request, res: Response) {
  await service.deleteCoupon(routeParam(req, 'id'), requestContext(req));
  return noContent(res);
}
