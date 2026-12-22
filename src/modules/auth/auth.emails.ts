import { APP_NAME } from '../../config/constants.ts';
import { emailLayout as layout } from '../../lib/email-layout.ts';
import type { MailMessage } from '../../lib/mailer.ts';

export function verificationEmail(to: string, name: string, url: string): MailMessage {
  return layout(
    to,
    `Confirm your email – ${APP_NAME}`,
    [
      `Hi ${name},`,
      `Thanks for creating an account with ${APP_NAME}. Please confirm your email address.`,
    ],
    { label: 'Confirm email', url },
    'This link expires in 48 hours. If you did not create an account, you can ignore this email.',
  );
}

export function passwordResetEmail(to: string, name: string, url: string): MailMessage {
  return layout(
    to,
    `Reset your password – ${APP_NAME}`,
    [`Hi ${name},`, 'We received a request to reset your password.'],
    { label: 'Reset password', url },
    'This link expires in 1 hour and works once. If you did not ask for this, ignore this email: your password stays the same.',
  );
}

export function staffInviteEmail(to: string, name: string, role: string, url: string): MailMessage {
  return layout(
    to,
    `You have been added to the ${APP_NAME} admin`,
    [
      `Hi ${name},`,
      `You have been given ${role} access to the ${APP_NAME} admin dashboard. Set a password to sign in.`,
    ],
    { label: 'Set your password', url },
    'This link expires in 72 hours. If you were not expecting this, contact the store owner.',
  );
}
