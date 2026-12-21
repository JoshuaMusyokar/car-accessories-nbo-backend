import type { Request, Response } from 'express';
import { requestContext } from '../../middleware/auth.ts';
import { ok, paginated } from '../../utils/response.ts';
import type { AdjustStockBody, TransactionsQuery } from './inventory.schema.ts';
import * as service from './inventory.service.ts';

export async function adjust(req: Request, res: Response) {
  return ok(res, await service.adjustStock(req.body as AdjustStockBody, requestContext(req)));
}

export async function transactions(req: Request, res: Response) {
  const { items, meta } = await service.listTransactions(req.query as unknown as TransactionsQuery);
  return paginated(res, items, meta);
}
