import type { Request, Response } from 'express';
import { currentUser } from '../../middleware/auth.ts';
import { ok } from '../../utils/response.ts';
import type {
  BestSellersQuery,
  CustomersReportQuery,
  MonthlyQuery,
  SalesQuery,
} from './reports.schema.ts';
import * as service from './reports.service.ts';

export async function dashboard(req: Request, res: Response) {
  return ok(res, await service.dashboard(currentUser(req).role));
}

export async function sales(req: Request, res: Response) {
  return ok(res, await service.salesReport(req.query as unknown as SalesQuery));
}

export async function bestSellers(req: Request, res: Response) {
  return ok(res, await service.bestSellersReport(req.query as unknown as BestSellersQuery));
}

export async function monthly(req: Request, res: Response) {
  return ok(res, await service.monthlyReport(req.query as unknown as MonthlyQuery));
}

export async function stock(_req: Request, res: Response) {
  return ok(res, await service.stockReport());
}

export async function customers(req: Request, res: Response) {
  return ok(res, await service.customersReport(req.query as unknown as CustomersReportQuery));
}
