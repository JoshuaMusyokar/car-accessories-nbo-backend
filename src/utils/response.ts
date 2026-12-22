import type { Response } from 'express';
import type { PageMeta } from './pagination.ts';

export function ok<T>(res: Response, data: T, status = 200): Response {
  return res.status(status).json({ success: true, data });
}

export function created<T>(res: Response, data: T): Response {
  return ok(res, data, 201);
}

export function paginated<T>(res: Response, data: T[], meta: PageMeta): Response {
  return res.status(200).json({ success: true, data, meta });
}

export function noContent(res: Response): Response {
  return res.status(204).end();
}
