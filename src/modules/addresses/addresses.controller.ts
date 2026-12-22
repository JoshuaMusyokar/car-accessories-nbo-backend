import type { Request, Response } from 'express';
import { currentUser } from '../../middleware/auth.ts';
import { routeParam } from '../../utils/async-handler.ts';
import { created, noContent, ok } from '../../utils/response.ts';
import type { CreateAddressBody, UpdateAddressBody } from './addresses.schema.ts';
import * as service from './addresses.service.ts';

export async function list(req: Request, res: Response) {
  return ok(res, await service.listAddresses(currentUser(req).id));
}

export async function get(req: Request, res: Response) {
  return ok(res, await service.getAddress(currentUser(req).id, routeParam(req, 'id')));
}

export async function create(req: Request, res: Response) {
  return created(
    res,
    await service.createAddress(currentUser(req).id, req.body as CreateAddressBody),
  );
}

export async function update(req: Request, res: Response) {
  return ok(
    res,
    await service.updateAddress(
      currentUser(req).id,
      routeParam(req, 'id'),
      req.body as UpdateAddressBody,
    ),
  );
}

export async function remove(req: Request, res: Response) {
  await service.deleteAddress(currentUser(req).id, routeParam(req, 'id'));
  return noContent(res);
}
