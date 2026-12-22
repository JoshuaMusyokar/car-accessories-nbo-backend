import type { User, UserStatus } from '../../generated/prisma/client.ts';
import { fromCents, toCents } from '../../utils/money.ts';
import type { AddressDto } from '../addresses/addresses.mapper.ts';
import type { OrderSummaryDto } from '../orders/orders.mapper.ts';

/** One row of the customer list, with order totals. */
export interface CustomerRow {
  id: string;
  fullName: string;
  email: string;
  phone: string | null;
  status: UserStatus;
  createdAt: Date;
  lastLoginAt: Date | null;
  orderCount: number;
  /** Paid orders only (the shop's real takings from this customer). */
  totalSpent: unknown;
  lastOrderAt: Date | null;
}

export interface CustomerListDto {
  id: string;
  fullName: string;
  email: string;
  phone: string | null;
  status: UserStatus;
  joinedAt: string;
  lastLoginAt: string | null;
  orderCount: number;
  totalSpent: number;
  lastOrderAt: string | null;
}

export function toCustomerListDto(r: CustomerRow): CustomerListDto {
  return {
    id: r.id,
    fullName: r.fullName,
    email: r.email,
    phone: r.phone,
    status: r.status,
    joinedAt: r.createdAt.toISOString(),
    lastLoginAt: r.lastLoginAt?.toISOString() ?? null,
    orderCount: Number(r.orderCount),
    totalSpent: fromCents(toCents(String(r.totalSpent ?? 0))),
    lastOrderAt: r.lastOrderAt?.toISOString() ?? null,
  };
}

export interface CustomerOrderDto extends OrderSummaryDto {
  id: string;
}

export interface CustomerDetailDto extends CustomerListDto {
  emailVerified: boolean;
  phoneVerified: boolean;
  reviewCount: number;
  wishlistCount: number;
  addresses: AddressDto[];
  recentOrders: CustomerOrderDto[];
}

/** Never includes the password hash, sessions or tokens. */
export function toCustomerDetailDto(
  user: User,
  stats: CustomerRow,
  extra: Pick<CustomerDetailDto, 'reviewCount' | 'wishlistCount' | 'addresses' | 'recentOrders'>,
): CustomerDetailDto {
  return {
    ...toCustomerListDto(stats),
    emailVerified: user.emailVerifiedAt !== null,
    phoneVerified: user.phoneVerifiedAt !== null,
    ...extra,
  };
}
