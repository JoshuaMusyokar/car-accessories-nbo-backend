import type { Request, Response } from 'express';
import { currentUser, requestContext } from '../../middleware/auth.ts';
import { routeParam } from '../../utils/async-handler.ts';
import { ok, paginated } from '../../utils/response.ts';
import type {
  AdminOrdersQuery,
  CancelOrderBody,
  MyOrdersQuery,
  TrackOrderQuery,
  UpdateNotesBody,
  UpdatePaymentBody,
  UpdateStatusBody,
} from './orders.schema.ts';
import * as service from './orders.service.ts';

// The orderNumber param is validated (upper-cased) by the route schema.
const orderNumber = (req: Request) => routeParam(req, 'orderNumber');

export async function listMine(req: Request, res: Response) {
  const { items, meta } = await service.listMyOrders(
    currentUser(req).id,
    req.query as unknown as MyOrdersQuery,
  );
  return paginated(res, items, meta);
}

export async function getMine(req: Request, res: Response) {
  return ok(res, await service.getMyOrder(currentUser(req).id, orderNumber(req)));
}

export async function cancelMine(req: Request, res: Response) {
  return ok(
    res,
    await service.cancelMyOrder(currentUser(req).id, orderNumber(req), req.body as CancelOrderBody),
  );
}

export async function track(req: Request, res: Response) {
  return ok(res, await service.trackOrder(req.query as unknown as TrackOrderQuery));
}

export async function adminList(req: Request, res: Response) {
  const { items, meta } = await service.adminListOrders(req.query as unknown as AdminOrdersQuery);
  return paginated(res, items, meta);
}

export async function adminCounts(_req: Request, res: Response) {
  return ok(res, await service.adminOrderCounts());
}

export async function adminGet(req: Request, res: Response) {
  return ok(res, await service.adminGetOrder(routeParam(req, 'id')));
}

export async function updateStatus(req: Request, res: Response) {
  return ok(
    res,
    await service.updateOrderStatus(
      routeParam(req, 'id'),
      req.body as UpdateStatusBody,
      requestContext(req),
    ),
  );
}

export async function updatePayment(req: Request, res: Response) {
  return ok(
    res,
    await service.updateOrderPayment(
      routeParam(req, 'id'),
      req.body as UpdatePaymentBody,
      requestContext(req),
    ),
  );
}

export async function updateNotes(req: Request, res: Response) {
  return ok(
    res,
    await service.updateOrderNotes(
      routeParam(req, 'id'),
      req.body as UpdateNotesBody,
      requestContext(req),
    ),
  );
}
