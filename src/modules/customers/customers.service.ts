import { Prisma } from '../../generated/prisma/client.ts';
import { audit, type RequestContext } from '../../lib/audit.ts';
import { prisma } from '../../lib/prisma.ts';
import { badRequest, notFound } from '../../utils/api-error.ts';
import { buildMeta, toSkipTake, type PageMeta } from '../../utils/pagination.ts';
import { normalizePhone } from '../../utils/phone.ts';
import { toAddressDto } from '../addresses/addresses.mapper.ts';
import { revokeAllSessions } from '../auth/session.service.ts';
import { orderListInclude, toOrderSummary } from '../orders/orders.mapper.ts';
import {
  toCustomerDetailDto,
  toCustomerListDto,
  type CustomerDetailDto,
  type CustomerListDto,
  type CustomerRow,
} from './customers.mapper.ts';
import type { CustomerStatusBody, ListCustomersQuery } from './customers.schema.ts';

const RECENT_ORDERS = 10;

const ORDER_BY: Record<ListCustomersQuery['sort'], Prisma.Sql> = {
  newest: Prisma.sql`u."createdAt" DESC, u.id`,
  oldest: Prisma.sql`u."createdAt" ASC, u.id`,
  name: Prisma.sql`u."fullName" ASC, u.id`,
  most_orders: Prisma.sql`"orderCount" DESC, u."createdAt" DESC, u.id`,
  top_spenders: Prisma.sql`"totalSpent" DESC, u."createdAt" DESC, u.id`,
  recent_order: Prisma.sql`"lastOrderAt" DESC NULLS LAST, u.id`,
};

function filters(query: Pick<ListCustomersQuery, 'q' | 'status'>): Prisma.Sql {
  const parts = [Prisma.sql`u.role = 'CUSTOMER'`];
  if (query.status) parts.push(Prisma.sql`u.status = ${query.status}::"UserStatus"`);
  if (query.q) {
    const like = `%${query.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const phone = normalizePhone(query.q) ?? query.q.replace(/\D/g, '');
    const byPhone =
      phone.length >= 4
        ? Prisma.sql` OR u.phone LIKE ${`%${phone.replace(/^0/, '')}%`}`
        : Prisma.empty;
    parts.push(Prisma.sql`(u."fullName" ILIKE ${like} OR u.email ILIKE ${like}${byPhone})`);
  }
  return Prisma.join(parts, ' AND ');
}

/** Per-customer order totals, computed once per row with a lateral join. */
const SELECT_ROWS = Prisma.sql`
  SELECT u.id, u."fullName", u.email, u.phone, u.status, u."createdAt", u."lastLoginAt",
         COALESCE(o.count, 0)::int AS "orderCount",
         COALESCE(o.spent, 0) AS "totalSpent",
         o.last AS "lastOrderAt"
  FROM "User" u
  LEFT JOIN LATERAL (
    SELECT COUNT(*) AS count,
           SUM("totalAmount") FILTER (WHERE "paymentStatus" = 'PAID') AS spent,
           MAX("placedAt") AS last
    FROM "Order" WHERE "userId" = u.id
  ) o ON true`;

export async function listCustomers(
  query: ListCustomersQuery,
): Promise<{ items: CustomerListDto[]; meta: PageMeta }> {
  const where = filters(query);
  const { skip, take } = toSkipTake(query);
  const [rows, [{ total }]] = await Promise.all([
    prisma.$queryRaw<CustomerRow[]>`${SELECT_ROWS} WHERE ${where}
      ORDER BY ${ORDER_BY[query.sort]} LIMIT ${take} OFFSET ${skip}`,
    prisma.$queryRaw<
      [{ total: number }]
    >`SELECT COUNT(*)::int AS total FROM "User" u WHERE ${where}`,
  ]);
  return { items: rows.map(toCustomerListDto), meta: buildMeta(query, total) };
}

export async function getCustomer(id: string): Promise<CustomerDetailDto> {
  const user = await prisma.user.findFirst({ where: { id, role: 'CUSTOMER' } });
  if (!user) throw notFound('Customer');
  const [[stats], addresses, orders, reviewCount, wishlistCount] = await Promise.all([
    prisma.$queryRaw<CustomerRow[]>`${SELECT_ROWS} WHERE u.id = ${id}`,
    prisma.address.findMany({
      where: { userId: id },
      include: { deliveryZone: true },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
    }),
    prisma.order.findMany({
      where: { userId: id },
      include: orderListInclude,
      orderBy: { placedAt: 'desc' },
      take: RECENT_ORDERS,
    }),
    prisma.review.count({ where: { userId: id } }),
    prisma.wishlistItem.count({ where: { userId: id } }),
  ]);
  return toCustomerDetailDto(user, stats!, {
    reviewCount,
    wishlistCount,
    addresses: addresses.map(toAddressDto),
    recentOrders: orders.map((o) => ({ id: o.id, ...toOrderSummary(o) })),
  });
}

/**
 * Suspends, disables or reactivates a customer account. Anything but ACTIVE
 * signs the customer out everywhere; their orders are untouched.
 */
export async function setCustomerStatus(
  id: string,
  body: CustomerStatusBody,
  ctx: RequestContext,
): Promise<CustomerDetailDto> {
  await prisma.$transaction(async (tx) => {
    const [user] = await tx.$queryRaw<{ id: string; status: string; role: string }[]>`
      SELECT id, status, role FROM "User" WHERE id = ${id} FOR UPDATE`;
    if (!user || user.role !== 'CUSTOMER') throw notFound('Customer');
    if (user.status === body.status) throw badRequest(`The account is already ${body.status}.`);
    await tx.user.update({ where: { id }, data: { status: body.status } });
    const sessionsEnded = body.status === 'ACTIVE' ? 0 : await revokeAllSessions(id, { db: tx });
    await audit(tx, ctx, {
      action: 'customer.status',
      entityType: 'User',
      entityId: id,
      changes: {
        before: { status: user.status },
        after: { status: body.status },
        reason: body.reason ?? null,
        sessionsEnded,
      },
    });
  });
  return getCustomer(id);
}
