import { ROLES } from '../../config/roles.ts';
import { Prisma } from '../../generated/prisma/client.ts';
import type { UserRole } from '../../generated/prisma/enums.ts';
import { prisma } from '../../lib/prisma.ts';
import { imageSet } from '../../lib/storage.ts';
import { nairobiDay } from '../../utils/dates.ts';
import { fromCents } from '../../utils/money.ts';
import { getLowStockDefault } from '../inventory/inventory.stock.ts';
import {
  orderListInclude,
  toAdminOrderRow,
  type AdminOrderRowDto,
} from '../orders/orders.mapper.ts';
import type {
  BestSellersQuery,
  CustomersReportQuery,
  GroupBy,
  MonthlyQuery,
  SalesQuery,
} from './reports.schema.ts';
import { bucket, int, kes, periods, resolveRange, SOLD, type Range } from './reports.sql.ts';

// ─── Sales ───────────────────────────────────────────────────────────────────

export interface SalesPoint {
  /** First Nairobi day of the period (YYYY-MM-DD). */
  period: string;
  /** Orders placed, not cancelled or refunded. */
  orders: number;
  /** Their totals (what customers committed to pay). */
  grossSales: number;
  discounts: number;
  deliveryFees: number;
  cancelled: number;
  /** Orders marked paid in the period (by payment date). */
  paidOrders: number;
  /** Money actually received: totals of orders marked paid, by payment date. */
  revenue: number;
}

interface SalesRow {
  period: string;
  orders: number;
  gross: unknown;
  discounts: unknown;
  fees: unknown;
  cancelled: number;
  paid_orders: number;
  revenue: unknown;
}

async function salesSeries(unit: GroupBy, range: Range): Promise<SalesPoint[]> {
  const rows = await prisma.$queryRaw<SalesRow[]>`
    WITH periods AS (${periods(unit, range)}),
    placed AS (
      SELECT ${bucket(unit, '"placedAt"')} AS period,
             COUNT(*) FILTER (WHERE ${SOLD})::int AS orders,
             COALESCE(SUM("totalAmount") FILTER (WHERE ${SOLD}), 0) AS gross,
             COALESCE(SUM("discountTotal") FILTER (WHERE ${SOLD}), 0) AS discounts,
             COALESCE(SUM("deliveryFee") FILTER (WHERE ${SOLD}), 0) AS fees,
             COUNT(*) FILTER (WHERE "status" = 'CANCELLED')::int AS cancelled
      FROM "Order" WHERE "placedAt" >= ${range.start} AND "placedAt" < ${range.end}
      GROUP BY 1
    ),
    paid AS (
      SELECT ${bucket(unit, '"paidAt"')} AS period, COUNT(*)::int AS paid_orders,
             SUM("totalAmount") AS revenue
      FROM "Order"
      WHERE "paymentStatus" = 'PAID' AND "paidAt" >= ${range.start} AND "paidAt" < ${range.end}
      GROUP BY 1
    )
    SELECT to_char(p.period, 'YYYY-MM-DD') AS period,
           COALESCE(placed.orders, 0) AS orders, placed.gross, placed.discounts, placed.fees,
           COALESCE(placed.cancelled, 0) AS cancelled,
           COALESCE(paid.paid_orders, 0) AS paid_orders, paid.revenue
    FROM periods p
    LEFT JOIN placed ON placed.period = p.period
    LEFT JOIN paid ON paid.period = p.period
    ORDER BY p.period`;
  return rows.map((r) => ({
    period: r.period,
    orders: int(r.orders),
    grossSales: kes(r.gross),
    discounts: kes(r.discounts),
    deliveryFees: kes(r.fees),
    cancelled: int(r.cancelled),
    paidOrders: int(r.paid_orders),
    revenue: kes(r.revenue),
  }));
}

export interface SalesTotals extends Omit<SalesPoint, 'period'> {
  averageOrderValue: number;
  itemsSold: number;
}

function sumSeries(series: SalesPoint[], itemsSold: number): SalesTotals {
  const c = { gross: 0, discounts: 0, fees: 0, revenue: 0 };
  const n = { orders: 0, cancelled: 0, paidOrders: 0 };
  for (const p of series) {
    c.gross += Math.round(p.grossSales * 100);
    c.discounts += Math.round(p.discounts * 100);
    c.fees += Math.round(p.deliveryFees * 100);
    c.revenue += Math.round(p.revenue * 100);
    n.orders += p.orders;
    n.cancelled += p.cancelled;
    n.paidOrders += p.paidOrders;
  }
  return {
    ...n,
    grossSales: fromCents(c.gross),
    discounts: fromCents(c.discounts),
    deliveryFees: fromCents(c.fees),
    revenue: fromCents(c.revenue),
    averageOrderValue: n.orders ? fromCents(Math.round(c.gross / n.orders)) : 0,
    itemsSold,
  };
}

async function itemsSold(range: Range): Promise<number> {
  const [row] = await prisma.$queryRaw<[{ units: number }]>`
    SELECT COALESCE(SUM(i."quantity"), 0)::int AS units
    FROM "OrderItem" i JOIN "Order" o ON o."id" = i."orderId"
    WHERE o."status" NOT IN ('CANCELLED', 'REFUNDED')
      AND o."placedAt" >= ${range.start} AND o."placedAt" < ${range.end}`;
  return int(row.units);
}

export async function salesReport(query: SalesQuery) {
  const range = resolveRange(query);
  const [series, units, byStatus, byMethod] = await Promise.all([
    salesSeries(query.groupBy, range),
    itemsSold(range),
    prisma.order.groupBy({
      by: ['status'],
      where: { placedAt: { gte: range.start, lt: range.end } },
      _count: { _all: true },
    }),
    prisma.order.groupBy({
      by: ['deliveryMethod'],
      where: {
        placedAt: { gte: range.start, lt: range.end },
        status: { notIn: ['CANCELLED', 'REFUNDED'] },
      },
      _count: { _all: true },
      _sum: { totalAmount: true },
    }),
  ]);
  return {
    from: range.fromDay,
    to: range.toDay,
    groupBy: query.groupBy,
    totals: sumSeries(series, units),
    series,
    byStatus: Object.fromEntries(byStatus.map((g) => [g.status, g._count._all])),
    byDeliveryMethod: byMethod.map((g) => ({
      method: g.deliveryMethod,
      orders: g._count._all,
      grossSales: kes(g._sum.totalAmount),
    })),
  };
}

// ─── Best sellers ────────────────────────────────────────────────────────────

export interface BestSellerDto {
  productId: string | null;
  name: string;
  sku: string;
  slug: string | null;
  image: ReturnType<typeof imageSet> | null;
  stockQuantity: number | null;
  unitsSold: number;
  orders: number;
  revenue: number;
}

async function bestSellerRows(range: Range, by: BestSellersQuery['by'], limit: number) {
  const order =
    by === 'revenue' ? Prisma.sql`revenue DESC, units DESC` : Prisma.sql`units DESC, revenue DESC`;
  return prisma.$queryRaw<
    {
      productId: string | null;
      name: string;
      sku: string;
      units: number;
      orders: number;
      revenue: unknown;
    }[]
  >`
    SELECT i."productId", MAX(i."productName") AS name, i."sku",
           SUM(i."quantity")::int AS units, COUNT(DISTINCT i."orderId")::int AS orders,
           SUM(i."subtotal") AS revenue
    FROM "OrderItem" i JOIN "Order" o ON o."id" = i."orderId"
    WHERE o."status" NOT IN ('CANCELLED', 'REFUNDED')
      AND o."placedAt" >= ${range.start} AND o."placedAt" < ${range.end}
    GROUP BY i."productId", i."sku"
    ORDER BY ${order}, name
    LIMIT ${limit}`;
}

async function withProducts(
  rows: Awaited<ReturnType<typeof bestSellerRows>>,
): Promise<BestSellerDto[]> {
  const ids = rows.map((r) => r.productId).filter((id): id is string => id !== null);
  const products = await prisma.product.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      slug: true,
      stockQuantity: true,
      images: { where: { isPrimary: true }, select: { url: true }, take: 1 },
    },
  });
  const byId = new Map(products.map((p) => [p.id, p]));
  return rows.map((r) => {
    const p = r.productId ? byId.get(r.productId) : undefined;
    const url = p?.images[0]?.url;
    return {
      productId: r.productId,
      name: r.name,
      sku: r.sku,
      slug: p?.slug ?? null,
      image: url ? imageSet(url) : null,
      stockQuantity: p?.stockQuantity ?? null,
      unitsSold: int(r.units),
      orders: int(r.orders),
      revenue: kes(r.revenue),
    };
  });
}

export async function bestSellersReport(query: BestSellersQuery) {
  const range = resolveRange(query);
  const [rows, categories] = await Promise.all([
    bestSellerRows(range, query.by, query.limit),
    prisma.$queryRaw<{ id: string | null; name: string | null; units: number; revenue: unknown }[]>`
      SELECT c."id", c."name", SUM(i."quantity")::int AS units, SUM(i."subtotal") AS revenue
      FROM "OrderItem" i
      JOIN "Order" o ON o."id" = i."orderId"
      LEFT JOIN "Product" p ON p."id" = i."productId"
      LEFT JOIN "Category" c ON c."id" = p."categoryId"
      WHERE o."status" NOT IN ('CANCELLED', 'REFUNDED')
        AND o."placedAt" >= ${range.start} AND o."placedAt" < ${range.end}
      GROUP BY c."id", c."name"
      ORDER BY revenue DESC`,
  ]);
  return {
    from: range.fromDay,
    to: range.toDay,
    by: query.by,
    products: await withProducts(rows),
    byCategory: categories.map((c) => ({
      categoryId: c.id,
      name: c.name ?? 'Deleted products',
      unitsSold: int(c.units),
      revenue: kes(c.revenue),
    })),
  };
}

// ─── Monthly ─────────────────────────────────────────────────────────────────

export async function monthlyReport(query: MonthlyQuery) {
  const year = query.year ?? Number(nairobiDay().slice(0, 4));
  const range = resolveRange({ from: `${year}-01-01`, to: `${year}-12-31` });
  const [series, units, signups] = await Promise.all([
    salesSeries('month', range),
    itemsSold(range),
    newCustomerCounts('month', range),
  ]);
  const signupsByMonth = new Map(signups.map((s) => [s.period, s.count]));
  return {
    year,
    totals: { ...sumSeries(series, units), newCustomers: signups.reduce((n, s) => n + s.count, 0) },
    months: series.map((p) => ({
      ...p,
      month: p.period.slice(0, 7),
      averageOrderValue: p.orders
        ? fromCents(Math.round(Math.round(p.grossSales * 100) / p.orders))
        : 0,
      newCustomers: signupsByMonth.get(p.period) ?? 0,
    })),
  };
}

// ─── Stock ───────────────────────────────────────────────────────────────────

/** Products not archived: what the shop is holding. */
export async function stockReport() {
  const lowDefault = await getLowStockDefault();
  const low = Prisma.sql`p."stockQuantity" > 0 AND p."stockQuantity" <= COALESCE(p."lowStockThreshold", ${lowDefault})`;
  const [[summary], byCategory] = await Promise.all([
    prisma.$queryRaw<
      [
        {
          products: number;
          active: number;
          out: number;
          low: number;
          units: number;
          retail: unknown;
          cost: unknown;
          nocost: number;
        },
      ]
    >`
      SELECT COUNT(*)::int AS products,
             COUNT(*) FILTER (WHERE p."status" = 'ACTIVE')::int AS active,
             COUNT(*) FILTER (WHERE p."stockQuantity" = 0)::int AS out,
             COUNT(*) FILTER (WHERE ${low})::int AS low,
             COALESCE(SUM(p."stockQuantity"), 0)::int AS units,
             COALESCE(SUM(p."stockQuantity" * COALESCE(p."discountPrice", p."price")), 0) AS retail,
             COALESCE(SUM(p."stockQuantity" * p."costPrice"), 0) AS cost,
             COUNT(*) FILTER (WHERE p."costPrice" IS NULL AND p."stockQuantity" > 0)::int AS nocost
      FROM "Product" p WHERE p."status" <> 'ARCHIVED'`,
    prisma.$queryRaw<
      {
        id: string;
        name: string;
        products: number;
        out: number;
        low: number;
        units: number;
        retail: unknown;
        cost: unknown;
      }[]
    >`
      SELECT c."id", c."name", COUNT(p."id")::int AS products,
             COUNT(*) FILTER (WHERE p."stockQuantity" = 0)::int AS out,
             COUNT(*) FILTER (WHERE ${low})::int AS low,
             COALESCE(SUM(p."stockQuantity"), 0)::int AS units,
             COALESCE(SUM(p."stockQuantity" * COALESCE(p."discountPrice", p."price")), 0) AS retail,
             COALESCE(SUM(p."stockQuantity" * p."costPrice"), 0) AS cost
      FROM "Product" p JOIN "Category" c ON c."id" = p."categoryId"
      WHERE p."status" <> 'ARCHIVED'
      GROUP BY c."id", c."name"
      ORDER BY retail DESC, c."name"`,
  ]);
  return {
    lowStockDefault: lowDefault,
    summary: {
      products: int(summary.products),
      activeProducts: int(summary.active),
      outOfStock: int(summary.out),
      lowStock: int(summary.low),
      unitsInStock: int(summary.units),
      /** Stock at today's selling prices. */
      retailValue: kes(summary.retail),
      /** Stock at cost, for products with a cost price. */
      costValue: kes(summary.cost),
      productsMissingCost: int(summary.nocost),
    },
    byCategory: byCategory.map((c) => ({
      categoryId: c.id,
      name: c.name,
      products: int(c.products),
      outOfStock: int(c.out),
      lowStock: int(c.low),
      unitsInStock: int(c.units),
      retailValue: kes(c.retail),
      costValue: kes(c.cost),
    })),
  };
}

// ─── Customers ───────────────────────────────────────────────────────────────

async function newCustomerCounts(unit: GroupBy, range: Range) {
  const rows = await prisma.$queryRaw<{ period: string; count: number }[]>`
    WITH periods AS (${periods(unit, range)}),
    joined AS (
      SELECT ${bucket(unit, '"createdAt"')} AS period, COUNT(*)::int AS count
      FROM "User"
      WHERE "role" = 'CUSTOMER' AND "createdAt" >= ${range.start} AND "createdAt" < ${range.end}
      GROUP BY 1
    )
    SELECT to_char(p.period, 'YYYY-MM-DD') AS period, COALESCE(j.count, 0) AS count
    FROM periods p LEFT JOIN joined j ON j.period = p.period ORDER BY p.period`;
  return rows.map((r) => ({ period: r.period, count: int(r.count) }));
}

export async function customersReport(query: CustomersReportQuery) {
  const range = resolveRange(query);
  const [signups, total, [buyers], top] = await Promise.all([
    newCustomerCounts(query.groupBy, range),
    prisma.user.count({ where: { role: 'CUSTOMER' } }),
    prisma.$queryRaw<[{ buyers: number; repeat: number; guest: number; account: number }]>`
      WITH ranged AS (
        SELECT "userId" FROM "Order"
        WHERE ${SOLD} AND "placedAt" >= ${range.start} AND "placedAt" < ${range.end}
      ),
      lifetime AS (
        SELECT "userId", COUNT(*) AS n FROM "Order"
        WHERE ${SOLD} AND "userId" IN (SELECT "userId" FROM ranged WHERE "userId" IS NOT NULL)
        GROUP BY "userId"
      )
      SELECT (SELECT COUNT(DISTINCT "userId") FROM ranged)::int AS buyers,
             (SELECT COUNT(*) FROM lifetime WHERE n > 1)::int AS repeat,
             (SELECT COUNT(*) FROM ranged WHERE "userId" IS NULL)::int AS guest,
             (SELECT COUNT(*) FROM ranged WHERE "userId" IS NOT NULL)::int AS account`,
    prisma.$queryRaw<{ id: string; fullName: string; orders: number; spent: unknown }[]>`
      SELECT u."id", u."fullName", COUNT(o."id")::int AS orders, SUM(o."totalAmount") AS spent
      FROM "Order" o JOIN "User" u ON u."id" = o."userId"
      WHERE o."paymentStatus" = 'PAID' AND o."paidAt" >= ${range.start} AND o."paidAt" < ${range.end}
      GROUP BY u."id", u."fullName"
      ORDER BY spent DESC, u."fullName"
      LIMIT 10`,
  ]);
  const buyerCount = int(buyers.buyers);
  return {
    from: range.fromDay,
    to: range.toDay,
    groupBy: query.groupBy,
    totals: {
      customers: total,
      newCustomers: signups.reduce((n, s) => n + s.count, 0),
      /** Account holders who ordered in the range. */
      buyers: buyerCount,
      /** Of those, how many have ordered more than once (ever). */
      repeatBuyers: int(buyers.repeat),
      repeatRate: buyerCount ? Math.round((int(buyers.repeat) / buyerCount) * 1000) / 10 : 0,
      guestOrders: int(buyers.guest),
      accountOrders: int(buyers.account),
    },
    newCustomers: signups,
    topCustomers: top.map((c) => ({
      customerId: c.id,
      fullName: c.fullName,
      paidOrders: int(c.orders),
      spent: kes(c.spent),
    })),
  };
}

// ─── Dashboard ───────────────────────────────────────────────────────────────

const OPEN_STATUSES = ['PENDING', 'CONFIRMED', 'PROCESSING', 'READY_FOR_DISPATCH'] as const;
const can = (role: UserRole, group: readonly UserRole[]) => group.includes(role);

async function salesHeadline() {
  const today = nairobiDay();
  const monthStart = `${today.slice(0, 8)}01`;
  const [[todayTotals], [monthTotals], open, [unpaid]] = await Promise.all([
    salesSeries('day', resolveRange({ from: today, to: today })),
    salesSeries('month', resolveRange({ from: monthStart, to: today })),
    prisma.order.groupBy({
      by: ['status'],
      where: { status: { in: [...OPEN_STATUSES] } },
      _count: { _all: true },
    }),
    prisma.$queryRaw<[{ n: number; amount: unknown }]>`
      SELECT COUNT(*)::int AS n, COALESCE(SUM("totalAmount"), 0) AS amount
      FROM "Order" WHERE "paymentStatus" = 'UNPAID' AND ${SOLD}`,
  ]);
  const openCounts = Object.fromEntries(OPEN_STATUSES.map((s) => [s, 0])) as Record<
    (typeof OPEN_STATUSES)[number],
    number
  >;
  for (const g of open) openCounts[g.status as (typeof OPEN_STATUSES)[number]] = g._count._all;
  return {
    today: todayTotals!,
    thisMonth: monthTotals!,
    /** Orders waiting for staff, by status. */
    openOrders: openCounts,
    /** Live orders not yet marked paid (e.g. cash on delivery still to collect). */
    unpaid: { orders: int(unpaid.n), amount: kes(unpaid.amount) },
  };
}

async function stockHeadline() {
  const lowDefault = await getLowStockDefault();
  const [[row], pendingReviews] = await Promise.all([
    prisma.$queryRaw<[{ out: number; low: number }]>`
      SELECT COUNT(*) FILTER (WHERE "stockQuantity" = 0)::int AS out,
             COUNT(*) FILTER (WHERE "stockQuantity" > 0
               AND "stockQuantity" <= COALESCE("lowStockThreshold", ${lowDefault}))::int AS low
      FROM "Product" WHERE "status" = 'ACTIVE'`,
    prisma.review.count({ where: { status: 'PENDING' } }),
  ]);
  return { outOfStock: int(row.out), lowStock: int(row.low), pendingReviews };
}

async function customerHeadline() {
  const today = nairobiDay();
  const month = resolveRange({ from: `${today.slice(0, 8)}01`, to: today });
  const [total, newThisMonth] = await Promise.all([
    prisma.user.count({ where: { role: 'CUSTOMER' } }),
    prisma.user.count({
      where: { role: 'CUSTOMER', createdAt: { gte: month.start, lt: month.end } },
    }),
  ]);
  return { total, newThisMonth };
}

async function recentOrders(): Promise<AdminOrderRowDto[]> {
  const rows = await prisma.order.findMany({
    include: orderListInclude,
    orderBy: { placedAt: 'desc' },
    take: 5,
  });
  return rows.map(toAdminOrderRow);
}

/**
 * One call for the admin home screen. Each section is null when the staff
 * member's role does not cover it, so the dashboard can hide that card.
 */
export async function dashboard(role: UserRole) {
  const orders = can(role, ROLES.orders);
  const range = resolveRange({});
  const [sales, chart, recent, stock, customers, top] = await Promise.all([
    orders ? salesHeadline() : null,
    orders ? salesSeries('day', range) : null,
    orders ? recentOrders() : null,
    can(role, ROLES.catalog) ? stockHeadline() : null,
    can(role, ROLES.management) ? customerHeadline() : null,
    bestSellerRows(range, 'quantity', 5).then(withProducts),
  ]);
  return {
    generatedAt: new Date().toISOString(),
    today: nairobiDay(),
    sales,
    /** Last 30 days, by Nairobi day. */
    salesChart: chart,
    recentOrders: recent,
    stock,
    customers,
    topProducts: top,
  };
}
