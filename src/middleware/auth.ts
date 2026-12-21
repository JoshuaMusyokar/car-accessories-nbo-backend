import type { Request, RequestHandler } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.ts';
import { ROLES } from '../config/roles.ts';
import type { SessionClient, UserRole } from '../generated/prisma/enums.ts';
import type { RequestContext } from '../lib/audit.ts';
import { prisma } from '../lib/prisma.ts';
import { forbidden, unauthorized } from '../utils/api-error.ts';

export interface AuthUser {
  id: string;
  role: UserRole;
  sessionId: string;
  client: SessionClient;
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: AuthUser;
  }
}

/** The JWT audience for each app, so a storefront token is never accepted by admin routes. */
export const TOKEN_AUDIENCE: Record<SessionClient, string> = {
  STOREFRONT: 'storefront',
  ADMIN: 'admin',
};

interface AccessPayload {
  sub: string;
  role: UserRole;
  sid: string;
  typ: 'access';
  aud: string;
}

export function verifyAccessToken(token: string): AuthUser {
  let payload: Partial<AccessPayload>;
  try {
    payload = jwt.verify(token, env.JWT_ACCESS_SECRET, {
      algorithms: ['HS256'],
      audience: [TOKEN_AUDIENCE.STOREFRONT, TOKEN_AUDIENCE.ADMIN],
    }) as Partial<AccessPayload>;
  } catch (err) {
    if (err instanceof jwt.TokenExpiredError) throw unauthorized('Access token expired');
    throw unauthorized('Invalid access token');
  }
  if (
    payload.typ !== 'access' ||
    typeof payload.sub !== 'string' ||
    typeof payload.sid !== 'string' ||
    !payload.role
  ) {
    throw unauthorized('Invalid access token');
  }
  const client: SessionClient = payload.aud === TOKEN_AUDIENCE.ADMIN ? 'ADMIN' : 'STOREFRONT';
  return { id: payload.sub, role: payload.role, sessionId: payload.sid, client };
}

function bearer(req: Request): string {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) throw unauthorized();
  return header.slice(7).trim();
}

/**
 * Any signed-in user, from either app (self-service routes: profile, password).
 * Stateless: access tokens live 15 minutes and refresh re-checks the account.
 */
export const requireAuth: RequestHandler = (req, _res, next) => {
  req.user = verifyAccessToken(bearer(req));
  next();
};

/** Signs the user in when a valid token is sent; carries on as a guest otherwise (carts). */
export const optionalAuth: RequestHandler = (req, _res, next) => {
  if (req.headers.authorization?.startsWith('Bearer ')) req.user = verifyAccessToken(bearer(req));
  next();
};

/**
 * Shopper routes (wishlist): a storefront session. Admin-app tokens are
 * refused so a staff dashboard session never silently becomes a shopper.
 */
export const requireShopper: RequestHandler = (req, _res, next) => {
  const user = verifyAccessToken(bearer(req));
  if (user.client !== 'STOREFRONT') throw unauthorized('Sign in to the shop');
  req.user = user;
  next();
};

/** Like requireShopper, but a request without a token carries on as a guest (cart). */
export const optionalShopper: RequestHandler = (req, res, next) => {
  if (!req.headers.authorization?.startsWith('Bearer ')) return next();
  requireShopper(req, res, next);
};

/**
 * Staff routes. Requires an admin-app token, then re-checks the database on
 * every request so that logging out, disabling an account or changing a role
 * takes effect immediately rather than when the access token expires.
 */
export function requireStaff(roles: readonly UserRole[] = ROLES.staff): RequestHandler {
  return async (req, _res, next) => {
    const token = verifyAccessToken(bearer(req));
    if (token.client !== 'ADMIN') throw unauthorized('Sign in to the admin dashboard');

    const session = await prisma.session.findUnique({
      where: { id: token.sessionId },
      select: {
        userId: true,
        revokedAt: true,
        replacedAt: true,
        user: { select: { role: true, status: true } },
      },
    });
    // A rotated session (replacedAt) is fine: its access token stays valid until it expires.
    // A revoked one without a replacement was logged out or cut off.
    if (!session || session.userId !== token.id || (session.revokedAt && !session.replacedAt)) {
      throw unauthorized('Session has ended. Sign in again.');
    }
    if (session.user.status !== 'ACTIVE') throw unauthorized('This account is not active');
    if (!roles.includes(session.user.role)) throw forbidden();

    req.user = { ...token, role: session.user.role };
    next();
  };
}

/** For handlers mounted behind requireAuth / requireStaff. */
export function currentUser(req: Request): AuthUser {
  if (!req.user) throw unauthorized();
  return req.user;
}

/** Who and where, for audit logs and sessions. */
export function requestContext(req: Request): RequestContext {
  return {
    actorId: req.user?.id,
    ip: req.ip,
    userAgent: req.get('user-agent') ?? undefined,
  };
}
