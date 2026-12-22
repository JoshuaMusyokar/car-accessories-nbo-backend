import type { Request, Response } from 'express';
import { AUTH } from '../../config/constants.ts';
import { env, isProduction } from '../../config/env.ts';
import type { SessionClient } from '../../generated/prisma/enums.ts';
import { currentUser, requestContext } from '../../middleware/auth.ts';
import { parseCookies } from '../../utils/cookies.ts';
import { ok } from '../../utils/response.ts';
import { toAccountDto, type AccountDto } from './auth.mapper.ts';
import type {
  ChangePasswordBody,
  LoginBody,
  RegisterBody,
  ResetPasswordBody,
  UpdateMeBody,
} from './auth.schema.ts';
import * as service from './auth.service.ts';
import * as sessions from './session.service.ts';

export interface SessionResponse {
  accessToken: string;
  tokenType: 'Bearer';
  /** Seconds until the access token expires; refresh shortly before. */
  expiresIn: number;
  user: AccountDto;
}

function cookieOptions(client: SessionClient) {
  return {
    httpOnly: true,
    // SameSite=None cookies must be Secure; production is always HTTPS.
    secure: isProduction || env.COOKIE_SAMESITE === 'none',
    sameSite: env.COOKIE_SAMESITE,
    path: AUTH.cookies[client].path,
  } as const;
}

const readRefreshCookie = (req: Request, client: SessionClient) =>
  parseCookies(req.headers.cookie)[AUTH.cookies[client].name];

function clearRefreshCookie(res: Response, client: SessionClient): void {
  res.clearCookie(AUTH.cookies[client].name, cookieOptions(client));
}

/** The refresh token goes only into the httpOnly cookie; the body carries the access token. */
function sendSession(res: Response, session: sessions.IssuedSession, status = 200) {
  res.cookie(AUTH.cookies[session.client].name, session.refreshToken, {
    ...cookieOptions(session.client),
    expires: session.refreshExpiresAt,
  });
  const body: SessionResponse = {
    accessToken: session.accessToken,
    tokenType: 'Bearer',
    expiresIn: session.expiresIn,
    user: toAccountDto(session.user),
  };
  return ok(res, body, status);
}

export async function register(req: Request, res: Response) {
  const session = await service.register(req.body as RegisterBody, requestContext(req));
  return sendSession(res, session, 201);
}

export const login = (client: SessionClient) => async (req: Request, res: Response) => {
  const session = await service.login(req.body as LoginBody, client, requestContext(req));
  return sendSession(res, session);
};

export const refresh = (client: SessionClient) => async (req: Request, res: Response) => {
  try {
    const session = await sessions.rotateSession(
      readRefreshCookie(req, client),
      client,
      requestContext(req),
    );
    return sendSession(res, session);
  } catch (err) {
    clearRefreshCookie(res, client);
    throw err;
  }
};

export const logout = (client: SessionClient) => async (req: Request, res: Response) => {
  await sessions.revokeSession(readRefreshCookie(req, client));
  clearRefreshCookie(res, client);
  return ok(res, { loggedOut: true });
};

export async function logoutAll(req: Request, res: Response) {
  const user = currentUser(req);
  const revoked = await service.logoutAll(user.id);
  clearRefreshCookie(res, user.client);
  return ok(res, { loggedOut: true, sessionsEnded: revoked });
}

export async function me(req: Request, res: Response) {
  return ok(res, toAccountDto(await service.getActiveUser(currentUser(req).id)));
}

export async function updateMe(req: Request, res: Response) {
  const user = await service.updateMe(currentUser(req).id, req.body as UpdateMeBody);
  return ok(res, toAccountDto(user));
}

export async function changePassword(req: Request, res: Response) {
  await service.changePassword(currentUser(req), req.body as ChangePasswordBody);
  return ok(res, { changed: true });
}

export async function verifyEmail(req: Request, res: Response) {
  const user = await service.verifyEmail((req.body as { token: string }).token);
  return ok(res, toAccountDto(user));
}

export async function resendVerification(req: Request, res: Response) {
  return ok(res, await service.resendVerification(currentUser(req).id));
}

export async function forgotPassword(req: Request, res: Response) {
  await service.forgotPassword((req.body as { email: string }).email);
  return ok(res, {
    message: 'If an account exists for this email, we have sent a link to reset the password.',
  });
}

export async function resetPassword(req: Request, res: Response) {
  await service.resetPassword(req.body as ResetPasswordBody);
  return ok(res, { reset: true });
}
