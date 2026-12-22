import type { Request, Response } from 'express';
import { currentUser } from '../../middleware/auth.ts';
import { routeParam } from '../../utils/async-handler.ts';
import { noContent, ok } from '../../utils/response.ts';
import type { ListNotificationsQuery } from './notifications.schema.ts';
import * as service from './notifications.service.ts';

const me = (req: Request) => currentUser(req).id;

export async function list(req: Request, res: Response) {
  const { items, meta } = await service.listNotifications(
    me(req),
    req.query as unknown as ListNotificationsQuery,
  );
  return res.json({ success: true, data: items, meta });
}

export async function unread(req: Request, res: Response) {
  return ok(res, await service.unreadCount(me(req)));
}

export async function read(req: Request, res: Response) {
  return ok(res, await service.markRead(me(req), routeParam(req, 'id')));
}

export async function readAll(req: Request, res: Response) {
  return ok(res, await service.markAllRead(me(req)));
}

export async function remove(req: Request, res: Response) {
  await service.deleteNotification(me(req), routeParam(req, 'id'));
  return noContent(res);
}

export async function clearRead(req: Request, res: Response) {
  return ok(res, await service.clearRead(me(req)));
}
