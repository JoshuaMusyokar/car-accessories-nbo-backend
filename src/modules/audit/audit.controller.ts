import type { Request, Response } from 'express';
import { paginated } from '../../utils/response.ts';
import type { AuditQuery } from './audit.schema.ts';
import * as service from './audit.service.ts';

export async function list(req: Request, res: Response) {
  const { items, meta } = await service.listAuditLogs(req.query as unknown as AuditQuery);
  return paginated(res, items, meta);
}
