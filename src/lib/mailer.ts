import nodemailer, { type Transporter } from 'nodemailer';
import { env, isTest } from '../config/env.ts';
import { logger } from './logger.ts';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
  replyTo?: string;
}

/** Messages "sent" while NODE_ENV=test, for assertions. */
export const testOutbox: MailMessage[] = [];

let transporter: Transporter | null = null;

function getTransporter(): Transporter | null {
  if (!env.SMTP_HOST) return null;
  transporter ??= nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_PORT === 465,
    auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
  });
  return transporter;
}

/** Sends an email. In development without SMTP it is logged; in tests it goes to `testOutbox`. */
export async function sendMail(message: MailMessage): Promise<void> {
  if (isTest) {
    testOutbox.push(message);
    return;
  }
  const transport = getTransporter();
  if (!transport) {
    logger.info({ to: message.to, subject: message.subject }, 'SMTP not configured; email skipped');
    return;
  }
  await transport.sendMail({ from: env.MAIL_FROM, ...message });
  logger.info({ to: message.to, subject: message.subject }, 'Email sent');
}

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Fire-and-forget: an email failure must never fail the request that triggered
 * it (registration, password reset). The failure is logged.
 */
export function sendMailSafely(message: MailMessage): void {
  sendMail(message).catch((err: unknown) =>
    logger.error({ err, to: message.to, subject: message.subject }, 'Email failed'),
  );
}
