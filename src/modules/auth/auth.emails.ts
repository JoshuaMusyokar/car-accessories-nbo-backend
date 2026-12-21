import { APP_NAME } from '../../config/constants.ts';
import { escapeHtml, type MailMessage } from '../../lib/mailer.ts';

/** A plain, mobile-friendly email: one message, one button, and the link as text for copying. */
function layout(
  to: string,
  subject: string,
  lines: string[],
  action: { label: string; url: string },
  footer: string,
): MailMessage {
  const text = [
    ...lines,
    '',
    `${action.label}: ${action.url}`,
    '',
    footer,
    '',
    `— ${APP_NAME}`,
  ].join('\n');
  const html = `<!doctype html>
<html><body style="margin:0;padding:24px;background:#f4f5f7;font-family:Arial,Helvetica,sans-serif;color:#111">
  <div style="max-width:520px;margin:0 auto;background:#fff;border-radius:10px;padding:28px">
    <p style="margin:0 0 20px;font-size:18px;font-weight:bold">${escapeHtml(APP_NAME)}</p>
    ${lines.map((l) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.5">${escapeHtml(l)}</p>`).join('\n    ')}
    <p style="margin:24px 0"><a href="${escapeHtml(action.url)}" style="display:inline-block;background:#1565ff;color:#fff;text-decoration:none;padding:13px 22px;border-radius:8px;font-weight:bold;font-size:15px">${escapeHtml(action.label)}</a></p>
    <p style="margin:0 0 8px;font-size:13px;color:#555">If the button does not work, copy this link into your browser:</p>
    <p style="margin:0 0 20px;font-size:13px;word-break:break-all"><a href="${escapeHtml(action.url)}" style="color:#1565ff">${escapeHtml(action.url)}</a></p>
    <p style="margin:0;font-size:13px;color:#555">${escapeHtml(footer)}</p>
  </div>
</body></html>`;
  return { to, subject, text, html };
}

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
