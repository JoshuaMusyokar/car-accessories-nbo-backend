import type { Request, Response } from 'express';
import { requestContext } from '../../middleware/auth.ts';
import { routeParam } from '../../utils/async-handler.ts';
import { created, ok, paginated } from '../../utils/response.ts';
import { toStaffDto } from './users.mapper.ts';
import type { CreateStaffBody, ListStaffQuery, UpdateStaffBody } from './users.schema.ts';
import * as service from './users.service.ts';

export async function list(req: Request, res: Response) {
  const { items, meta } = await service.listStaff(req.query as unknown as ListStaffQuery);
  return paginated(res, items.map(toStaffDto), meta);
}

export async function get(req: Request, res: Response) {
  return ok(res, toStaffDto(await service.getStaff(routeParam(req, 'id'))));
}

export async function create(req: Request, res: Response) {
  const user = await service.createStaff(req.body as CreateStaffBody, requestContext(req));
  return created(res, toStaffDto(user));
}

export async function update(req: Request, res: Response) {
  const user = await service.updateStaff(
    routeParam(req, 'id'),
    req.body as UpdateStaffBody,
    requestContext(req),
  );
  return ok(res, toStaffDto(user));
}

export async function revokeSessions(req: Request, res: Response) {
  const count = await service.revokeStaffSessions(routeParam(req, 'id'), requestContext(req));
  return ok(res, { sessionsEnded: count });
}
