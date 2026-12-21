import type { Prisma } from '../generated/prisma/client.ts';
import { logger } from './logger.ts';
import type { Db } from './prisma.ts';

/** Who did something, from where. Controllers build it from the request; services stay HTTP-free. */
export interface RequestContext {
  actorId?: string;
  ip?: string;
  userAgent?: string;
}

export interface AuditEntry {
  /** Verb in "entity.action" form, e.g. "user.create", "auth.admin_login". */
  action: string;
  entityType: string;
  entityId?: string;
  /** Changed fields only. Never pass passwords, hashes or tokens. */
  changes?: Prisma.InputJsonValue;
}

const SECRET_KEYS = /password|token|secret|hash/i;

/** Drops anything that looks like a secret, as a second line of defence. */
function scrub(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(scrub);
  // Decimal, Date and similar: store their JSON form ("4999.5", ISO dates).
  if (
    value &&
    typeof value === 'object' &&
    'toJSON' in value &&
    typeof value.toJSON === 'function'
  ) {
    return value.toJSON();
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => !SECRET_KEYS.test(key))
        .map(([key, v]) => [key, scrub(v)]),
    );
  }
  return value;
}

/**
 * Records an administrative action. Pass the transaction client so the audit row
 * commits (or rolls back) with the change it describes.
 */
export async function audit(db: Db, ctx: RequestContext, entry: AuditEntry): Promise<void> {
  await db.auditLog.create({
    data: {
      actorId: ctx.actorId ?? null,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      changes:
        entry.changes === undefined ? undefined : (scrub(entry.changes) as Prisma.InputJsonValue),
      ip: ctx.ip?.slice(0, 64) ?? null,
      userAgent: ctx.userAgent?.slice(0, 300) ?? null,
    },
  });
  logger.info({ action: entry.action, entityId: entry.entityId, actorId: ctx.actorId }, 'Audit');
}

/** Before/after of only the fields that changed. */
export function diff<T extends Record<string, unknown>>(
  before: T,
  after: Partial<T>,
): { before: Partial<T>; after: Partial<T> } | null {
  const b: Partial<T> = {};
  const a: Partial<T> = {};
  for (const key of Object.keys(after) as (keyof T)[]) {
    const next = after[key];
    if (next === undefined) continue;
    const prev = before[key];
    const same =
      prev instanceof Date && next instanceof Date
        ? prev.getTime() === next.getTime()
        : JSON.stringify(prev) === JSON.stringify(next);
    if (!same) {
      b[key] = prev;
      a[key] = next;
    }
  }
  return Object.keys(a).length ? { before: b, after: a } : null;
}
