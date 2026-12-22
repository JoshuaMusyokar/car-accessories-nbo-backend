import { z } from 'zod';
import { AUTH } from '../../config/constants.ts';
import { normalizePhone } from '../../utils/phone.ts';

export const email = z.email('Enter a valid email address').trim().toLowerCase().max(200);

export const password = z
  .string()
  .min(AUTH.passwordMinLength, `Password must be at least ${AUTH.passwordMinLength} characters`)
  .max(200)
  .regex(/[a-zA-Z]/, 'Password must contain a letter')
  .regex(/\d/, 'Password must contain a number');

/** Kenyan numbers in any common format (07…, +254 7…, 7…), normalised to 2547XXXXXXXX. */
export const phone = z
  .string()
  .trim()
  .max(30)
  .transform((v, ctx) => {
    const normalized = normalizePhone(v);
    if (!normalized) {
      ctx.addIssue({ code: 'custom', message: 'Enter a valid phone number, e.g. 0712 345 678' });
      return z.NEVER;
    }
    return normalized;
  });

export const fullName = z.string().trim().min(2, 'Enter your full name').max(100);

export const registerBody = z.object({ fullName, email, phone, password }).strict();

export const loginBody = z
  .object({
    /** Email address or phone number. */
    identifier: z.string().trim().min(3, 'Enter your email or phone number').max(200),
    password: z.string().min(1, 'Enter your password').max(200),
  })
  .strict();

export const emailBody = z.object({ email }).strict();
export const tokenBody = z.object({ token: z.string().trim().min(20).max(200) }).strict();
export const resetPasswordBody = z
  .object({ token: z.string().trim().min(20).max(200), password })
  .strict();

export const changePasswordBody = z
  .object({ currentPassword: z.string().min(1).max(200), newPassword: password })
  .strict()
  .refine((v) => v.currentPassword !== v.newPassword, {
    path: ['newPassword'],
    message: 'New password must be different from the current one',
  });

export const updateMeBody = z
  .object({
    fullName: fullName.optional(),
    phone: phone.optional(),
    email: email.optional(),
    /** Required to change the email address. */
    currentPassword: z.string().min(1).max(200).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).some((k) => k !== 'currentPassword'), {
    message: 'Nothing to update',
  });

export type RegisterBody = z.infer<typeof registerBody>;
export type LoginBody = z.infer<typeof loginBody>;
export type ResetPasswordBody = z.infer<typeof resetPasswordBody>;
export type ChangePasswordBody = z.infer<typeof changePasswordBody>;
export type UpdateMeBody = z.infer<typeof updateMeBody>;
