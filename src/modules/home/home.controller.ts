import type { Request, Response } from 'express';
import { ok } from '../../utils/response.ts';
import * as service from './home.service.ts';

export async function get(_req: Request, res: Response) {
  return ok(res, await service.home());
}
