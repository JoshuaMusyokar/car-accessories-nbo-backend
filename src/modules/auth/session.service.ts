import jwt from 'jsonwebtoken';
import { AUTH } from '../../config/constants.ts';
import { env } from '../../config/env.ts';
import type { SessionClient } from '../../generated/prisma/enums.ts';
import type { User } from '../../generated/prisma/client.ts';
import type { RequestContext } from '../../lib/audit.ts';
import { logger } from '../../lib/logger.ts';
import { prisma, type Db } from '../../lib/prisma.ts';
import { TOKEN_AUDIENCE } from '../../middleware/auth.ts';
import { unauthorized } from '../../utils/api-error.ts';
import { parseDurationMs } from '../../utils/duration.ts';
import { hashToken, randomToken } from '../../utils/tokens.ts';

const accessTtlSeconds = Math.floor(parseDurationMs(env.JWT_ACCESS_TTL) / 1000);

/** Sliding session length per app: customers stay signed in longer on their phones. */
export const sessionTtlMs: Record<SessionClient, number> = {
  STOREFRONT: parseDurationMs(env.CUSTOMER_SESSION_TTL),
  ADMIN: parseDurationMs(env.STAFF_SESSION_TTL),
};

export interface IssuedSession {
  user: User;
  client: SessionClient;
  sessionId: string;
  accessToken: string;
  /** Raw refresh token: goes into the httpOnly cookie, never into a response body or log. */
  refreshToken: string;
  /** Access token lifetime in seconds. */
  expiresIn: number;
  refreshExpiresAt: Date;
}

function signAccess(user: Pick<User, 'id' | 'role'>, sessionId: string, client: SessionClient) {
  return jwt.sign(
    { sub: user.id, role: user.role, sid: sessionId, typ: 'access' },
    env.JWT_ACCESS_SECRET,
    { algorithm: 'HS256', expiresIn: accessTtlSeconds, audience: TOKEN_AUDIENCE[client] },
  );
}

async function createSession(
  db: Db,
  user: User,
  client: SessionClient,
  ctx: RequestContext,
  familyId?: string,
): Promise<IssuedSession> {
  const refreshToken = randomToken();
  const expiresAt = new Date(Date.now() + sessionTtlMs[client]);
  const session = await db.session.create({
    data: {
      userId: user.id,
      tokenHash: hashToken(refreshToken),
      familyId: familyId ?? randomToken(),
      client,
      userAgent: ctx.userAgent?.slice(0, 300),
      ip: ctx.ip?.slice(0, 64),
      expiresAt,
    },
  });
  return {
    user,
    client,
    sessionId: session.id,
    accessToken: signAccess(user, session.id, client),
    refreshToken,
    expiresIn: accessTtlSeconds,
    refreshExpiresAt: expiresAt,
  };
}

/** A new session (new family) after a successful sign-in or registration. */
export function startSession(
  user: User,
  client: SessionClient,
  ctx: RequestContext,
  db: Db = prisma,
): Promise<IssuedSession> {
  return createSession(db, user, client, ctx);
}

/**
 * Exchanges a refresh token for a new one (rotation) and a new access token.
 *
 * - A token is single-use. Presenting it again within a few seconds (two tabs
 *   refreshing together) gets a fresh session in the same family.
 * - Presenting it later means it was copied: every session in the family is
 *   revoked and the user must sign in again.
 * - A token from the other app (storefront ↔ admin) is rejected.
 */
export async function rotateSession(
  rawToken: string | undefined,
  client: SessionClient,
  ctx: RequestContext,
): Promise<IssuedSession> {
  if (!rawToken) throw unauthorized('Not signed in');
  const session = await prisma.session.findUnique({
    where: { tokenHash: hashToken(rawToken) },
    include: { user: true },
  });
  if (!session || session.client !== client) throw unauthorized('Invalid session');
  if (session.expiresAt <= new Date()) throw unauthorized('Session expired. Sign in again.');
  if (session.user.status !== 'ACTIVE') {
    await revokeAllSessions(session.userId);
    throw unauthorized('This account is not active');
  }
  if (client === 'ADMIN' && session.user.role === 'CUSTOMER') {
    await revokeAllSessions(session.userId);
    throw unauthorized('This account no longer has admin access');
  }

  if (session.revokedAt) return handleUsedToken(session, ctx);

  // Claim the token atomically: if two requests race, exactly one rotates it.
  const now = new Date();
  const claimed = await prisma.session.updateMany({
    where: { id: session.id, revokedAt: null },
    data: { revokedAt: now, replacedAt: now },
  });
  if (claimed.count === 0) {
    const current = await prisma.session.findUniqueOrThrow({ where: { id: session.id } });
    return handleUsedToken({ ...current, user: session.user }, ctx);
  }
  return createSession(prisma, session.user, client, ctx, session.familyId);
}

async function handleUsedToken(
  session: { familyId: string; replacedAt: Date | null; user: User; client: SessionClient },
  ctx: RequestContext,
): Promise<IssuedSession> {
  if (!session.replacedAt) throw unauthorized('Session has ended. Sign in again.');
  if (Date.now() - session.replacedAt.getTime() <= AUTH.refreshReuseGraceMs) {
    return createSession(prisma, session.user, session.client, ctx, session.familyId);
  }
  const { count } = await prisma.session.updateMany({
    where: { familyId: session.familyId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  logger.warn(
    { userId: session.user.id, revoked: count, ip: ctx.ip },
    'Refresh token reused after rotation: session family revoked',
  );
  throw unauthorized('Session ended for your security. Sign in again.');
}

/** Logout: revokes the presented refresh token. Unknown tokens are ignored. */
export async function revokeSession(rawToken: string | undefined): Promise<void> {
  if (!rawToken) return;
  await prisma.session.updateMany({
    where: { tokenHash: hashToken(rawToken), revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

/** Signs a user out everywhere (optionally keeping one session, e.g. the current device). */
export async function revokeAllSessions(
  userId: string,
  options: { exceptSessionId?: string; db?: Db } = {},
): Promise<number> {
  const { count } = await (options.db ?? prisma).session.updateMany({
    where: {
      userId,
      revokedAt: null,
      ...(options.exceptSessionId ? { id: { not: options.exceptSessionId } } : {}),
    },
    data: { revokedAt: new Date() },
  });
  return count;
}

/** Housekeeping: drops long-dead sessions and email tokens. Run daily by the server. */
export async function pruneExpiredAuthData(
  now = new Date(),
): Promise<{ sessions: number; tokens: number }> {
  const dayMs = 86_400_000;
  const sessions = await prisma.session.deleteMany({
    where: {
      OR: [
        { expiresAt: { lt: new Date(now.getTime() - dayMs) } },
        { revokedAt: { lt: new Date(now.getTime() - 30 * dayMs) } },
      ],
    },
  });
  const tokens = await prisma.authToken.deleteMany({
    where: { expiresAt: { lt: new Date(now.getTime() - 7 * dayMs) } },
  });
  return { sessions: sessions.count, tokens: tokens.count };
}
