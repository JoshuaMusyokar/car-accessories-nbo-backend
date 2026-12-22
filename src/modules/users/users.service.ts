import { AUTH, LINK_PATHS } from '../../config/constants.ts';
import { urls } from '../../config/env.ts';
import { STAFF_ROLES } from '../../config/roles.ts';
import type { Prisma, User } from '../../generated/prisma/client.ts';
import { audit, diff, type RequestContext } from '../../lib/audit.ts';
import { sendMailSafely } from '../../lib/mailer.ts';
import { prisma, type Tx } from '../../lib/prisma.ts';
import { badRequest, conflict, notFound } from '../../utils/api-error.ts';
import { buildMeta, toSkipTake, type PageMeta } from '../../utils/pagination.ts';
import { staffInviteEmail } from '../auth/auth.emails.ts';
import { createEmailToken, hashPassword } from '../auth/auth.service.ts';
import { revokeAllSessions } from '../auth/session.service.ts';
import type { CreateStaffBody, ListStaffQuery, UpdateStaffBody } from './users.schema.ts';

const ROLE_LABELS: Record<string, string> = {
  SUPER_ADMIN: 'Super Admin',
  ADMIN: 'Admin',
  INVENTORY_MANAGER: 'Inventory Manager',
  ORDER_MANAGER: 'Order Manager',
};

const staffWhere = { role: { in: [...STAFF_ROLES] } } satisfies Prisma.UserWhereInput;

export async function listStaff(query: ListStaffQuery): Promise<{ items: User[]; meta: PageMeta }> {
  const where: Prisma.UserWhereInput = {
    ...staffWhere,
    ...(query.role ? { role: query.role } : {}),
    ...(query.status ? { status: query.status } : {}),
    ...(query.q
      ? {
          OR: [
            { fullName: { contains: query.q, mode: 'insensitive' } },
            { email: { contains: query.q, mode: 'insensitive' } },
            { phone: { contains: query.q.replace(/\D/g, '') || query.q } },
          ],
        }
      : {}),
  };
  const [items, total] = await prisma.$transaction([
    prisma.user.findMany({
      where,
      orderBy: [{ role: 'asc' }, { fullName: 'asc' }],
      ...toSkipTake(query),
    }),
    prisma.user.count({ where }),
  ]);
  return { items, meta: buildMeta(query, total) };
}

export async function getStaff(id: string, db: Tx | typeof prisma = prisma): Promise<User> {
  const user = await db.user.findFirst({ where: { id, ...staffWhere } });
  if (!user) throw notFound('Staff member');
  return user;
}

/**
 * Adds a staff member. With a password they can sign in at once; without one
 * they get an email link (valid 72 hours) to set their own.
 */
export async function createStaff(body: CreateStaffBody, ctx: RequestContext): Promise<User> {
  const existing = await prisma.user.findUnique({ where: { email: body.email } });
  if (existing) {
    throw conflict('An account with this email already exists', [
      { path: 'email', message: 'Already registered' },
    ]);
  }
  return prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        fullName: body.fullName,
        email: body.email,
        phone: body.phone ?? null,
        role: body.role,
        // Unusable until set: a random hash nobody knows.
        passwordHash: await hashPassword(body.password ?? crypto.randomUUID()),
        emailVerifiedAt: null,
      },
    });
    if (!body.password) {
      const token = await createEmailToken(tx, user.id, 'PASSWORD_RESET', AUTH.staffInviteTtlMs);
      sendMailSafely(
        staffInviteEmail(
          user.email,
          user.fullName,
          ROLE_LABELS[user.role] ?? user.role,
          `${urls.admin}${LINK_PATHS.setPassword}?token=${encodeURIComponent(token)}`,
        ),
      );
    }
    await audit(tx, ctx, {
      action: 'user.create',
      entityType: 'User',
      entityId: user.id,
      changes: { email: user.email, role: user.role, invited: !body.password },
    });
    return user;
  });
}

/**
 * Counts active Super Admins, locking their rows. Two Super Admins demoting
 * each other at the same moment are serialised: the second waits, recounts,
 * and is refused, so the shop is never left without one.
 */
async function activeSuperAdmins(tx: Tx): Promise<number> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "User" WHERE role = 'SUPER_ADMIN' AND status = 'ACTIVE' FOR UPDATE`;
  return rows.length;
}

export async function updateStaff(
  id: string,
  body: UpdateStaffBody,
  ctx: RequestContext,
): Promise<User> {
  const changesAccess = body.role !== undefined || body.status !== undefined;
  if (changesAccess && id === ctx.actorId) {
    throw badRequest('You cannot change your own role or status. Ask another Super Admin.');
  }
  return prisma.$transaction(async (tx) => {
    const before = await getStaff(id, tx);
    const losesSuperAdmin =
      before.role === 'SUPER_ADMIN' &&
      before.status === 'ACTIVE' &&
      ((body.role !== undefined && body.role !== 'SUPER_ADMIN') ||
        (body.status !== undefined && body.status !== 'ACTIVE'));
    if (losesSuperAdmin && (await activeSuperAdmins(tx)) <= 1) {
      throw badRequest('There must always be at least one active Super Admin.');
    }

    const after = await tx.user.update({
      where: { id },
      data: { fullName: body.fullName, phone: body.phone, role: body.role, status: body.status },
    });
    if (body.status !== undefined && body.status !== 'ACTIVE') {
      await revokeAllSessions(id, { db: tx });
    }
    const changes = diff(
      { fullName: before.fullName, phone: before.phone, role: before.role, status: before.status },
      { fullName: body.fullName, phone: body.phone, role: body.role, status: body.status },
    );
    if (changes) {
      await audit(tx, ctx, { action: 'user.update', entityType: 'User', entityId: id, changes });
    }
    return after;
  });
}

/** Signs a staff member out of every device (e.g. a lost phone). */
export async function revokeStaffSessions(id: string, ctx: RequestContext): Promise<number> {
  return prisma.$transaction(async (tx) => {
    await getStaff(id, tx);
    const count = await revokeAllSessions(id, { db: tx });
    await audit(tx, ctx, {
      action: 'user.revoke_sessions',
      entityType: 'User',
      entityId: id,
      changes: { sessionsEnded: count },
    });
    return count;
  });
}
