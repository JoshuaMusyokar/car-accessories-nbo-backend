import type { Request, Response } from 'express';
import { requestContext } from '../../middleware/auth.ts';
import { routeParam } from '../../utils/async-handler.ts';
import { ok, paginated } from '../../utils/response.ts';
import type { CustomerStatusBody, ListCustomersQuery } from './customers.schema.ts';
import * as service from './customers.service.ts';

export async function list(req: Request, res: Response) {
  const { items, meta } = await service.listCustomers(req.query as unknown as ListCustomersQuery);
  return paginated(res, items, meta);
}

export async function get(req: Request, res: Response) {
  return ok(res, await service.getCustomer(routeParam(req, 'id')));
}

export async function setStatus(req: Request, res: Response) {
  return ok(
    res,
    await service.setCustomerStatus(
      routeParam(req, 'id'),
      req.body as CustomerStatusBody,
      requestContext(req),
    ),
  );
}
