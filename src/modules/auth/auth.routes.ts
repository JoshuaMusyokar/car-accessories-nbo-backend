import { urls } from '../../config/env.ts';
import { trustedOrigin } from '../../middleware/origin.ts';
import { createApiRouter, type ApiRouter } from '../../lib/api-router.ts';
import { requireAuth } from '../../middleware/auth.ts';
import type { Limiters } from '../../middleware/rate-limit.ts';
import * as controller from './auth.controller.ts';
import {
  changePasswordBody,
  emailBody,
  loginBody,
  registerBody,
  resetPasswordBody,
  tokenBody,
  updateMeBody,
} from './auth.schema.ts';

/** Cookie-only endpoints accept browser requests from their own app only (CSRF). */
const storefrontOrigin = trustedOrigin(urls.storefront);
const adminOrigin = trustedOrigin(urls.admin);

const SESSION_NOTE =
  'Returns an access token (send as `Authorization: Bearer …`) and sets the refresh token as an httpOnly cookie.';

/** /api/v1/auth: customers (storefront), plus self-service routes any signed-in user can call. */
export function authRoutes(limiters: Limiters): ApiRouter {
  const r = createApiRouter({ path: '/auth', tag: 'Auth', secured: false });

  r.post(
    '/register',
    {
      summary: 'Create a customer account',
      description: SESSION_NOTE,
      body: registerBody,
      status: 201,
      limit: limiters.register,
    },
    controller.register,
  );
  r.post(
    '/login',
    {
      summary: 'Sign in to the storefront with email or phone',
      description: `${SESSION_NOTE} Phone numbers are accepted in any common format (0712…, +254 712…).`,
      body: loginBody,
      limit: [limiters.loginIp, limiters.login],
    },
    controller.login('STOREFRONT'),
  );
  r.post(
    '/refresh',
    {
      summary: 'Rotate the storefront refresh cookie and get a new access token',
      guard: storefrontOrigin,
    },
    controller.refresh('STOREFRONT'),
  );
  r.post(
    '/logout',
    { summary: 'Sign out this device', guard: storefrontOrigin },
    controller.logout('STOREFRONT'),
  );
  r.post(
    '/logout-all',
    { summary: 'Sign out of every device', secured: true },
    requireAuth,
    controller.logoutAll,
  );

  r.get('/me', { summary: 'Current account', secured: true }, requireAuth, controller.me);
  r.patch(
    '/me',
    {
      summary: 'Update name, phone or email',
      description: 'Changing the email needs `currentPassword` and sends a new confirmation link.',
      body: updateMeBody,
      secured: true,
    },
    requireAuth,
    controller.updateMe,
  );
  r.patch(
    '/me/password',
    {
      summary: 'Change password (signs out other devices)',
      body: changePasswordBody,
      secured: true,
    },
    requireAuth,
    controller.changePassword,
  );

  r.post(
    '/verify-email',
    {
      summary: 'Confirm an email address with the emailed token',
      body: tokenBody,
      limit: limiters.loginIp,
    },
    controller.verifyEmail,
  );
  r.post(
    '/verify-email/resend',
    { summary: 'Send the confirmation email again', secured: true },
    requireAuth,
    controller.resendVerification,
  );
  r.post(
    '/forgot-password',
    {
      summary: 'Email a password reset link',
      description: 'Always answers the same way, whether or not the email is registered.',
      body: emailBody,
      limit: limiters.accountEmail,
    },
    controller.forgotPassword,
  );
  r.post(
    '/reset-password',
    {
      summary: 'Set a new password with the emailed token (also completes staff invitations)',
      body: resetPasswordBody,
      limit: limiters.loginIp,
    },
    controller.resetPassword,
  );
  return r;
}

/** /api/v1/admin/auth: staff sign-in for the admin dashboard (its own cookie and token audience). */
export function adminAuthRoutes(limiters: Limiters): ApiRouter {
  const r = createApiRouter({ path: '/admin/auth', tag: 'Admin: Auth', secured: false });
  r.post(
    '/login',
    {
      summary: 'Staff sign-in to the admin dashboard',
      description: SESSION_NOTE,
      body: loginBody,
      limit: [limiters.loginIp, limiters.login],
    },
    controller.login('ADMIN'),
  );
  r.post(
    '/refresh',
    { summary: 'Rotate the admin refresh cookie and get a new access token', guard: adminOrigin },
    controller.refresh('ADMIN'),
  );
  r.post(
    '/logout',
    { summary: 'Sign out of the admin on this device', guard: adminOrigin },
    controller.logout('ADMIN'),
  );
  return r;
}
