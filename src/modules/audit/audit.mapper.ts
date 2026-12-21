import type { AuditLog, UserRole } from '../../generated/prisma/client.ts';

export interface AuditLogDto {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  /** { before, after } of the changed fields; secrets are never stored. */
  changes: unknown;
  actor: { id: string; fullName: string; role: UserRole } | null;
  ip: string | null;
  userAgent: string | null;
  createdAt: string;
}

export function toAuditLogDto(
  row: AuditLog & { actor: { id: string; fullName: string; role: UserRole } | null },
): AuditLogDto {
  return {
    id: row.id,
    action: row.action,
    entityType: row.entityType,
    entityId: row.entityId,
    changes: row.changes ?? null,
    actor: row.actor,
    ip: row.ip,
    userAgent: row.userAgent,
    createdAt: row.createdAt.toISOString(),
  };
}
