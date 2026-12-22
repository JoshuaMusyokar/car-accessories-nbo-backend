import type { Prisma } from '../../generated/prisma/client.ts';
import { prisma } from '../../lib/prisma.ts';
import { badRequest } from '../../utils/api-error.ts';
import { nairobiDayRange } from '../../utils/dates.ts';
import { buildMeta, toSkipTake, type PageMeta } from '../../utils/pagination.ts';
import { toAuditLogDto, type AuditLogDto } from './audit.mapper.ts';
import type { AuditQuery } from './audit.schema.ts';

/** Newest first. Read-only: the audit log is never edited through the API. */
export async function listAuditLogs(
  query: AuditQuery,
): Promise<{ items: AuditLogDto[]; meta: PageMeta }> {
  const createdAt: Prisma.DateTimeFilter = {};
  if (query.from) createdAt.gte = nairobiDayRange(query.from).gte;
  if (query.to) createdAt.lt = nairobiDayRange(query.to).lt;
  if (createdAt.gte && createdAt.lt && createdAt.gte >= createdAt.lt) {
    throw badRequest('`from` must be on or before `to`.');
  }
  const where: Prisma.AuditLogWhereInput = {
    entityType: query.entityType,
    entityId: query.entityId,
    actorId: query.actorId,
    action: query.action?.endsWith('.') ? { startsWith: query.action } : query.action,
    createdAt: query.from || query.to ? createdAt : undefined,
  };
  const [rows, total] = await Promise.all([
    prisma.auditLog.findMany({
      where,
      include: { actor: { select: { id: true, fullName: true, role: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...toSkipTake(query),
    }),
    prisma.auditLog.count({ where }),
  ]);
  return { items: rows.map(toAuditLogDto), meta: buildMeta(query, total) };
}
