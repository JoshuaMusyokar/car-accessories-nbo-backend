import type { Coupon, Prisma } from '../../generated/prisma/client.ts';
import { audit, diff, type RequestContext } from '../../lib/audit.ts';
import { prisma, type Db } from '../../lib/prisma.ts';
import { badRequest, conflict, notFound } from '../../utils/api-error.ts';
import { toCents, toDecimal, toMoney } from '../../utils/money.ts';
import { buildMeta, toSkipTake, type PageMeta } from '../../utils/pagination.ts';
import { toAdminCoupon, type AdminCouponDto } from './coupons.mapper.ts';
import {
  couponProblems,
  type CreateCouponBody,
  type ListCouponsQuery,
  type UpdateCouponBody,
} from './coupons.schema.ts';

const money = (v: number | null | undefined) =>
  v === undefined ? undefined : v === null ? null : toDecimal(toCents(v));

function columns(body: UpdateCouponBody): Prisma.CouponUpdateInput {
  const { value, minSubtotal, maxDiscount, ...rest } = body;
  return {
    ...rest,
    value: value === undefined ? undefined : toDecimal(toCents(value)),
    minSubtotal: money(minSubtotal),
    maxDiscount: money(maxDiscount),
  };
}

async function totals(ids: string[]): Promise<Map<string, number>> {
  if (!ids.length) return new Map();
  const rows = await prisma.couponRedemption.groupBy({
    by: ['couponId'],
    where: { couponId: { in: ids } },
    _sum: { amount: true },
  });
  return new Map(rows.map((r) => [r.couponId, toMoney(r._sum.amount) ?? 0]));
}

export async function listCoupons(
  query: ListCouponsQuery,
): Promise<{ items: AdminCouponDto[]; meta: PageMeta }> {
  const where: Prisma.CouponWhereInput = {
    ...(query.q ? { code: { contains: query.q.toUpperCase() } } : {}),
    ...(query.active !== undefined ? { isActive: query.active } : {}),
  };
  const [rows, total] = await prisma.$transaction([
    prisma.coupon.findMany({ where, orderBy: { createdAt: 'desc' }, ...toSkipTake(query) }),
    prisma.coupon.count({ where }),
  ]);
  const sums = await totals(rows.map((r) => r.id));
  return {
    items: rows.map((c) => toAdminCoupon(c, sums.get(c.id) ?? 0)),
    meta: buildMeta(query, total),
  };
}

async function getCoupon(db: Db, id: string): Promise<Coupon> {
  const coupon = await db.coupon.findUnique({ where: { id } });
  if (!coupon) throw notFound('Coupon');
  return coupon;
}

export async function adminGet(id: string): Promise<AdminCouponDto> {
  const coupon = await getCoupon(prisma, id);
  return toAdminCoupon(coupon, (await totals([id])).get(id) ?? 0);
}

async function assertCodeFree(db: Db, code: string, exceptId?: string) {
  const clash = await db.coupon.findFirst({
    where: { code, ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { id: true },
  });
  if (clash)
    throw conflict('A coupon with this code already exists', [{ path: 'code', message: 'Taken' }]);
}

export async function createCoupon(
  body: CreateCouponBody,
  ctx: RequestContext,
): Promise<AdminCouponDto> {
  const coupon = await prisma.$transaction(async (tx) => {
    await assertCodeFree(tx, body.code);
    const coupon = await tx.coupon.create({
      data: { ...(columns(body) as Prisma.CouponCreateInput), code: body.code, type: body.type },
    });
    await audit(tx, ctx, {
      action: 'coupon.create',
      entityType: 'Coupon',
      entityId: coupon.id,
      changes: { code: coupon.code, type: coupon.type, value: body.value ?? 0 },
    });
    return coupon;
  });
  return toAdminCoupon(coupon);
}

export async function updateCoupon(
  id: string,
  body: UpdateCouponBody,
  ctx: RequestContext,
): Promise<AdminCouponDto> {
  await prisma.$transaction(async (tx) => {
    const before = await getCoupon(tx, id);
    const merged = {
      type: body.type ?? before.type,
      value: body.value ?? toMoney(before.value) ?? 0,
      maxDiscount: body.maxDiscount === undefined ? toMoney(before.maxDiscount) : body.maxDiscount,
      startsAt: body.startsAt === undefined ? before.startsAt : body.startsAt,
      endsAt: body.endsAt === undefined ? before.endsAt : body.endsAt,
    };
    const problems = couponProblems(merged);
    if (problems.length) throw badRequest(problems[0]!.message, problems);
    if (body.code && body.code !== before.code) {
      if (before.usedCount > 0) {
        throw conflict(
          'This coupon has been used, so its code cannot change. Create a new coupon instead.',
        );
      }
      await assertCodeFree(tx, body.code, id);
    }
    const data = columns(body);
    await tx.coupon.update({ where: { id }, data });
    const changes = diff(before, data as Partial<Coupon>);
    if (changes) {
      await audit(tx, ctx, {
        action: 'coupon.update',
        entityType: 'Coupon',
        entityId: id,
        changes: changes as unknown as Prisma.InputJsonValue,
      });
    }
  });
  return adminGet(id);
}

/** Only never-used coupons can be deleted; used ones are deactivated so order history stays intact. */
export async function deleteCoupon(id: string, ctx: RequestContext): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const coupon = await getCoupon(tx, id);
    const redemptions = await tx.couponRedemption.count({ where: { couponId: id } });
    if (redemptions > 0 || coupon.usedCount > 0) {
      throw conflict('This coupon has been used on orders. Deactivate it instead.');
    }
    await tx.coupon.delete({ where: { id } });
    await audit(tx, ctx, {
      action: 'coupon.delete',
      entityType: 'Coupon',
      entityId: id,
      changes: { code: coupon.code },
    });
  });
}
