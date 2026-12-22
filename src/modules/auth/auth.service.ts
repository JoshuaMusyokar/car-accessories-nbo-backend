import bcrypt from 'bcryptjs';
import { AUTH, LINK_PATHS } from '../../config/constants.ts';
import { urls } from '../../config/env.ts';
import { isStaffRole } from '../../config/roles.ts';
import type { AuthTokenType, SessionClient } from '../../generated/prisma/enums.ts';
import type { User } from '../../generated/prisma/client.ts';
import { audit, type RequestContext } from '../../lib/audit.ts';
import { logger } from '../../lib/logger.ts';
import { sendMailSafely } from '../../lib/mailer.ts';
import { prisma, type Db } from '../../lib/prisma.ts';
import type { AuthUser } from '../../middleware/auth.ts';
import {
  badRequest,
  conflict,
  forbidden,
  notFound,
  rateLimited,
  unauthorized,
} from '../../utils/api-error.ts';
import { normalizePhone } from '../../utils/phone.ts';
import { hashToken, randomToken } from '../../utils/tokens.ts';
import { passwordResetEmail, verificationEmail } from './auth.emails.ts';
import type {
  ChangePasswordBody,
  LoginBody,
  RegisterBody,
  ResetPasswordBody,
  UpdateMeBody,
} from './auth.schema.ts';
import { revokeAllSessions, startSession, type IssuedSession } from './session.service.ts';

/** Compared against when the account does not exist, so response time does not reveal it. */
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', AUTH.bcryptCost);

const INVALID_LOGIN = 'Incorrect email/phone or password';

export function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, AUTH.bcryptCost);
}

// ─── Email tokens ────────────────────────────────────────────────────────────

/** Creates a single-use emailed token (stored hashed) and invalidates older ones of the same type. */
export async function createEmailToken(
  db: Db,
  userId: string,
  type: AuthTokenType,
  ttlMs: number,
): Promise<string> {
  await db.authToken.updateMany({
    where: { userId, type, usedAt: null },
    data: { usedAt: new Date() },
  });
  const token = randomToken();
  await db.authToken.create({
    data: { userId, type, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + ttlMs) },
  });
  return token;
}

/** Finds a usable token and marks it used in the same statement, so it cannot be used twice. */
async function consumeEmailToken(db: Db, raw: string, type: AuthTokenType) {
  const token = await db.authToken.findUnique({
    where: { tokenHash: hashToken(raw) },
    include: { user: true },
  });
  const invalid = badRequest('This link is invalid or has expired. Request a new one.', [
    { path: 'token', message: 'Invalid or expired' },
  ]);
  if (!token || token.type !== type || token.usedAt || token.expiresAt <= new Date()) throw invalid;
  const { count } = await db.authToken.updateMany({
    where: { id: token.id, usedAt: null },
    data: { usedAt: new Date() },
  });
  if (count === 0) throw invalid;
  return token;
}

const appUrl = (user: Pick<User, 'role'>) =>
  isStaffRole(user.role) ? urls.admin : urls.storefront;
const link = (base: string, path: string, token: string) =>
  `${base}${path}?token=${encodeURIComponent(token)}`;

async function sendVerification(db: Db, user: User): Promise<void> {
  const token = await createEmailToken(
    db,
    user.id,
    'EMAIL_VERIFICATION',
    AUTH.emailVerificationTtlMs,
  );
  sendMailSafely(
    verificationEmail(user.email, user.fullName, link(appUrl(user), LINK_PATHS.verifyEmail, token)),
  );
}

// ─── Registration and sign-in ────────────────────────────────────────────────

/** Customer self-registration. Signs the customer in straight away; email confirmation follows. */
export async function register(body: RegisterBody, ctx: RequestContext): Promise<IssuedSession> {
  const taken = await prisma.user.findFirst({
    where: { OR: [{ email: body.email }, { phone: body.phone }] },
    select: { email: true, phone: true },
  });
  if (taken) {
    const field = taken.email === body.email ? 'email' : 'phone';
    throw conflict(
      field === 'email'
        ? 'An account with this email already exists. Sign in or reset your password.'
        : 'An account with this phone number already exists. Sign in or reset your password.',
      [{ path: field, message: 'Already registered' }],
    );
  }

  const user = await prisma.user.create({
    data: {
      fullName: body.fullName,
      email: body.email,
      phone: body.phone,
      passwordHash: await hashPassword(body.password),
      role: 'CUSTOMER',
      lastLoginAt: new Date(),
    },
  });
  await sendVerification(prisma, user);
  return startSession(user, 'STOREFRONT', ctx);
}

/** Finds the account for an email address or a phone number (any common Kenyan format). */
async function findByIdentifier(identifier: string): Promise<User | null> {
  if (identifier.includes('@')) {
    return prisma.user.findUnique({ where: { email: identifier.trim().toLowerCase() } });
  }
  const phone = normalizePhone(identifier);
  return phone ? prisma.user.findUnique({ where: { phone } }) : null;
}

export async function login(
  body: LoginBody,
  client: SessionClient,
  ctx: RequestContext,
): Promise<IssuedSession> {
  const user = await findByIdentifier(body.identifier);
  const valid = await bcrypt.compare(body.password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !valid) {
    if (client === 'ADMIN') logger.warn({ ip: ctx.ip }, 'Failed admin sign-in');
    throw unauthorized(INVALID_LOGIN);
  }
  // The password was right, so it is safe to say why the account cannot sign in.
  if (user.status !== 'ACTIVE') {
    throw forbidden('This account has been suspended. Please contact the store.');
  }
  if (client === 'ADMIN' && !isStaffRole(user.role)) {
    throw forbidden('This account does not have access to the admin dashboard.');
  }

  const signedIn = await prisma.user.update({
    where: { id: user.id },
    data: { lastLoginAt: new Date() },
  });
  if (client === 'ADMIN') {
    await audit(
      prisma,
      { ...ctx, actorId: user.id },
      {
        action: 'auth.admin_login',
        entityType: 'User',
        entityId: user.id,
      },
    );
  }
  return startSession(signedIn, client, ctx);
}

// ─── Email verification ──────────────────────────────────────────────────────

export async function verifyEmail(rawToken: string): Promise<User> {
  return prisma.$transaction(async (tx) => {
    const token = await consumeEmailToken(tx, rawToken, 'EMAIL_VERIFICATION');
    return tx.user.update({
      where: { id: token.userId },
      data: { emailVerifiedAt: token.user.emailVerifiedAt ?? new Date() },
    });
  });
}

/** At most 3 verification emails per 15 minutes per account. */
export async function resendVerification(userId: string): Promise<{ alreadyVerified: boolean }> {
  const user = await getActiveUser(userId);
  if (user.emailVerifiedAt) return { alreadyVerified: true };
  const recent = await prisma.authToken.count({
    where: {
      userId,
      type: 'EMAIL_VERIFICATION',
      createdAt: { gt: new Date(Date.now() - 15 * 60_000) },
    },
  });
  if (recent >= 3) throw rateLimited('Too many emails requested. Try again in 15 minutes.');
  await sendVerification(prisma, user);
  return { alreadyVerified: false };
}

// ─── Passwords ───────────────────────────────────────────────────────────────

/**
 * Sends a reset link if an active account has this email. Always succeeds, so the
 * response never reveals whether an email is registered.
 */
export async function forgotPassword(email: string): Promise<void> {
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user || user.status !== 'ACTIVE') return;
  const token = await createEmailToken(prisma, user.id, 'PASSWORD_RESET', AUTH.passwordResetTtlMs);
  sendMailSafely(
    passwordResetEmail(
      user.email,
      user.fullName,
      link(appUrl(user), LINK_PATHS.resetPassword, token),
    ),
  );
}

/**
 * Sets a new password from an emailed link (also used by staff invitations).
 * Signs the account out everywhere, and confirms the email (the link proved it).
 */
export async function resetPassword(body: ResetPasswordBody): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const token = await consumeEmailToken(tx, body.token, 'PASSWORD_RESET');
    if (token.user.status !== 'ACTIVE') {
      throw badRequest('This account is not active. Please contact the store.');
    }
    await tx.user.update({
      where: { id: token.userId },
      data: {
        passwordHash: await hashPassword(body.password),
        emailVerifiedAt: token.user.emailVerifiedAt ?? new Date(),
      },
    });
    await revokeAllSessions(token.userId, { db: tx });
  });
}

/** Changes the password and signs out every other device; the current one stays signed in. */
export async function changePassword(auth: AuthUser, body: ChangePasswordBody): Promise<void> {
  const user = await getActiveUser(auth.id);
  if (!(await bcrypt.compare(body.currentPassword, user.passwordHash))) {
    throw badRequest('Current password is incorrect', [
      { path: 'currentPassword', message: 'Incorrect password' },
    ]);
  }
  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: user.id },
      data: { passwordHash: await hashPassword(body.newPassword) },
    });
    await revokeAllSessions(user.id, { exceptSessionId: auth.sessionId, db: tx });
  });
}

// ─── Own account ─────────────────────────────────────────────────────────────

export async function getActiveUser(id: string): Promise<User> {
  const user = await prisma.user.findUnique({ where: { id } });
  if (!user || user.status !== 'ACTIVE') throw notFound('Account');
  return user;
}

/**
 * Updates name, phone or email. Changing the email needs the current password,
 * marks the new address unconfirmed and sends a confirmation link to it.
 */
export async function updateMe(userId: string, body: UpdateMeBody): Promise<User> {
  const user = await getActiveUser(userId);
  const emailChanged = body.email !== undefined && body.email !== user.email;
  if (emailChanged) {
    if (!body.currentPassword || !(await bcrypt.compare(body.currentPassword, user.passwordHash))) {
      throw badRequest('Enter your current password to change your email', [
        { path: 'currentPassword', message: 'Incorrect password' },
      ]);
    }
  }
  const updated = await prisma.$transaction(async (tx) => {
    const next = await tx.user.update({
      where: { id: userId },
      data: {
        fullName: body.fullName,
        phone: body.phone,
        ...(emailChanged ? { email: body.email, emailVerifiedAt: null } : {}),
      },
    });
    if (emailChanged) await sendVerification(tx, next);
    return next;
  });
  return updated;
}

/** "Sign out of all devices". */
export async function logoutAll(userId: string): Promise<number> {
  return revokeAllSessions(userId);
}

/** HTTP Basic credentials for the production API docs: active Super Admins and Admins only. */
export async function verifyDocsCredentials(email: string, password: string): Promise<boolean> {
  const user = await prisma.user.findUnique({ where: { email: email.trim().toLowerCase() } });
  const valid = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
  return Boolean(
    user && valid && user.status === 'ACTIVE' && ['SUPER_ADMIN', 'ADMIN'].includes(user.role),
  );
}
