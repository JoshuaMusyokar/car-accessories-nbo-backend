import type { Request, Response } from 'express';
import { requestContext } from '../../middleware/auth.ts';
import { uploadedFiles } from '../../middleware/upload.ts';
import { ok } from '../../utils/response.ts';
import type { UpdateSettingsBody } from './settings.schema.ts';
import * as service from './settings.service.ts';

export async function getPublic(_req: Request, res: Response) {
  return ok(res, await service.publicSettings());
}

export async function getAdmin(_req: Request, res: Response) {
  return ok(res, await service.adminSettings());
}

export async function update(req: Request, res: Response) {
  return ok(res, await service.updateSettings(req.body as UpdateSettingsBody, requestContext(req)));
}

export async function setLogo(req: Request, res: Response) {
  const [file] = uploadedFiles(req);
  return ok(res, await service.setLogo(file!.buffer, requestContext(req)));
}

export async function removeLogo(req: Request, res: Response) {
  return ok(res, await service.removeLogo(requestContext(req)));
}
