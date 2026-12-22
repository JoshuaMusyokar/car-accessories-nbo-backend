import type { User } from '../../generated/prisma/client.ts';

/** The signed-in user's own account. Never includes the password hash. */
export interface AccountDto {
  id: string;
  fullName: string;
  email: string;
  phone: string | null;
  role: User['role'];
  status: User['status'];
  emailVerified: boolean;
  createdAt: string;
}

export function toAccountDto(u: User): AccountDto {
  return {
    id: u.id,
    fullName: u.fullName,
    email: u.email,
    phone: u.phone,
    role: u.role,
    status: u.status,
    emailVerified: u.emailVerifiedAt != null,
    createdAt: u.createdAt.toISOString(),
  };
}
