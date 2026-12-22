import type { Request, Response } from 'express';
import { requestContext } from '../../middleware/auth.ts';
import { routeParam } from '../../utils/async-handler.ts';
import { created, noContent, ok, paginated } from '../../utils/response.ts';
import type {
  CreateZoneBody,
  DeliveriesQuery,
  DeliveryStatusBody,
  MatchZoneQuery,
  ReorderZonesBody,
  UpdateDeliveryBody,
  UpdateZoneBody,
} from './delivery.schema.ts';
import * as service from './delivery.service.ts';

const id = (req: Request) => routeParam(req, 'id');

export async function publicZones(_req: Request, res: Response) {
  return ok(res, await service.publicZones());
}

export async function matchZone(req: Request, res: Response) {
  return ok(res, await service.matchPublicZone(req.query as unknown as MatchZoneQuery));
}

export async function listZones(_req: Request, res: Response) {
  return ok(res, await service.listZones());
}

export async function getZone(req: Request, res: Response) {
  return ok(res, await service.getZone(id(req)));
}

export async function createZone(req: Request, res: Response) {
  return created(res, await service.createZone(req.body as CreateZoneBody, requestContext(req)));
}

export async function updateZone(req: Request, res: Response) {
  return ok(
    res,
    await service.updateZone(id(req), req.body as UpdateZoneBody, requestContext(req)),
  );
}

export async function reorderZones(req: Request, res: Response) {
  return ok(res, await service.reorderZones(req.body as ReorderZonesBody, requestContext(req)));
}

export async function deleteZone(req: Request, res: Response) {
  await service.deleteZone(id(req), requestContext(req));
  return noContent(res);
}

export async function listDeliveries(req: Request, res: Response) {
  const { items, meta } = await service.listDeliveries(req.query as unknown as DeliveriesQuery);
  return paginated(res, items, meta);
}

export async function getDelivery(req: Request, res: Response) {
  return ok(res, await service.getDelivery(id(req)));
}

export async function updateDelivery(req: Request, res: Response) {
  return ok(
    res,
    await service.updateDelivery(id(req), req.body as UpdateDeliveryBody, requestContext(req)),
  );
}

export async function updateStatus(req: Request, res: Response) {
  return ok(
    res,
    await service.updateDeliveryStatus(
      id(req),
      req.body as DeliveryStatusBody,
      requestContext(req),
    ),
  );
}
