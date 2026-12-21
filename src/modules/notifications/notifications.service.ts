import type { Notification, Prisma } from '../../generated/prisma/client.ts';
import type { NotificationType } from '../../generated/prisma/enums.ts';
import { prisma } from '../../lib/prisma.ts';
import { notFound } from '../../utils/api-error.ts';
import { buildMeta, toSkipTake, type PageMeta } from '../../utils/pagination.ts';
import type { ListNotificationsQuery } from './notifications.schema.ts';

export interface NotificationDto {
  id: string;
  type: NotificationType;
  title: string;
  body: string;
  /** App path to open (storefront for customers, admin for staff). */
  link: string | null;
  data: Prisma.JsonValue | null;
  read: boolean;
  createdAt: string;
}

const toDto = (n: Notification): NotificationDto => ({
  id: n.id,
  type: n.type,
  title: n.title,
  body: n.body,
  link: n.link,
  data: n.data,
  read: n.readAt !== null,
  createdAt: n.createdAt.toISOString(),
});

/** Every call is scoped to the signed-in user: another user's notification is a 404. */
export async function listNotifications(
  userId: string,
  query: ListNotificationsQuery,
): Promise<{ items: NotificationDto[]; meta: PageMeta & { unread: number } }> {
  const where: Prisma.NotificationWhereInput = {
    userId,
    ...(query.unread ? { readAt: null } : {}),
  };
  const [rows, total, unread] = await Promise.all([
    prisma.notification.findMany({ where, orderBy: { createdAt: 'desc' }, ...toSkipTake(query) }),
    prisma.notification.count({ where }),
    prisma.notification.count({ where: { userId, readAt: null } }),
  ]);
  return { items: rows.map(toDto), meta: { ...buildMeta(query, total), unread } };
}

/** Cheap enough to poll for the bell badge. */
export async function unreadCount(userId: string): Promise<{ unread: number }> {
  return { unread: await prisma.notification.count({ where: { userId, readAt: null } }) };
}

export async function markRead(userId: string, id: string): Promise<NotificationDto> {
  await prisma.notification.updateMany({
    where: { id, userId, readAt: null },
    data: { readAt: new Date() },
  });
  const n = await prisma.notification.findFirst({ where: { id, userId } });
  if (!n) throw notFound('Notification');
  return toDto(n);
}

export async function markAllRead(userId: string): Promise<{ updated: number }> {
  const { count } = await prisma.notification.updateMany({
    where: { userId, readAt: null },
    data: { readAt: new Date() },
  });
  return { updated: count };
}

export async function deleteNotification(userId: string, id: string): Promise<void> {
  const { count } = await prisma.notification.deleteMany({ where: { id, userId } });
  if (count === 0) throw notFound('Notification');
}

export async function clearRead(userId: string): Promise<{ deleted: number }> {
  const { count } = await prisma.notification.deleteMany({
    where: { userId, readAt: { not: null } },
  });
  return { deleted: count };
}

/** Daily: read notifications older than 90 days. */
export async function pruneOldNotifications(): Promise<number> {
  const { count } = await prisma.notification.deleteMany({
    where: { readAt: { not: null }, createdAt: { lt: new Date(Date.now() - 90 * 86_400_000) } },
  });
  return count;
}
