import type { DeliveryZone, Prisma } from '../../generated/prisma/client.ts';
import type { DeliveryStatus, OrderStatus } from '../../generated/prisma/enums.ts';
import { audit, diff, type RequestContext } from '../../lib/audit.ts';
import { sendMailSafely } from '../../lib/mailer.ts';
import { prisma, type Tx } from '../../lib/prisma.ts';
import { badRequest, conflict, notFound } from '../../utils/api-error.ts';
import { nairobiDayRange } from '../../utils/dates.ts';
import { toCents, toDecimal } from '../../utils/money.ts';
import { buildMeta, toSkipTake, type PageMeta } from '../../utils/pagination.ts';
import { deliveryFailedEmail } from '../orders/orders.emails.ts';
import { applyStatusChange, lockOrder } from '../orders/orders.lifecycle.ts';
import { customerView, emailStatus, loadOrder } from '../orders/orders.service.ts';
import { loadStoreRules } from '../settings/settings.store.ts';
import {
  deliveryInclude,
  toAdminZoneDto,
  toDeliveryDto,
  type AdminZoneDto,
  type DeliveryDto,
  type DeliveryRow,
} from './delivery.mapper.ts';
import type {
  CreateZoneBody,
  DeliveriesQuery,
  DeliveryStatusBody,
  MatchZoneQuery,
  ReorderZonesBody,
  UpdateDeliveryBody,
  UpdateZoneBody,
} from './delivery.schema.ts';
import { activeZones, matchZone, toZoneDto, type ZoneDto } from './delivery.zones.ts';

// ─── Public ──────────────────────────────────────────────────────────────────

export async function publicZones(): Promise<ZoneDto[]> {
  return (await activeZones()).map(toZoneDto);
}

/** "Delivery to Westlands: KSh 300, today or tomorrow" on the product page. */
export async function matchPublicZone(query: MatchZoneQuery): Promise<{ zone: ZoneDto | null }> {
  const zone = matchZone(await activeZones(), query.county, query.town);
  return { zone: zone ? toZoneDto(zone) : null };
}

// ─── Admin: zones ────────────────────────────────────────────────────────────

const zoneCount = { _count: { select: { deliveries: true, addresses: true } } } as const;
const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

export async function listZones(): Promise<AdminZoneDto[]> {
  const zones = await prisma.deliveryZone.findMany({
    include: zoneCount,
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
  });
  return zones.map(toAdminZoneDto);
}

async function getZoneRow(tx: Tx, id: string) {
  const zone = await tx.deliveryZone.findUnique({ where: { id }, include: zoneCount });
  if (!zone) throw notFound('Delivery zone');
  return zone;
}

export async function getZone(id: string): Promise<AdminZoneDto> {
  return toAdminZoneDto(await getZoneRow(prisma, id));
}

/**
 * Addresses are matched to zones by town, so two active zones in one county
 * must not both list a town, and a county has at most one county-wide zone.
 */
async function assertNoOverlap(
  tx: Tx,
  zone: Pick<DeliveryZone, 'county' | 'towns' | 'isActive'>,
  excludeId?: string,
): Promise<void> {
  if (!zone.isActive) return;
  const others = (
    await tx.deliveryZone.findMany({
      where: { isActive: true, id: excludeId ? { not: excludeId } : undefined },
    })
  ).filter((z) => norm(z.county) === norm(zone.county));
  if (zone.towns.length === 0) {
    const wide = others.find((z) => z.towns.length === 0);
    if (wide) {
      throw conflict(`${wide.name} already covers all of ${zone.county}`, [
        { path: 'towns', message: 'List the towns this zone covers' },
      ]);
    }
    return;
  }
  const details = zone.towns.flatMap((t) => {
    const other = others.find((z) => z.towns.some((x) => norm(x) === norm(t)));
    return other ? [{ path: 'towns', message: `${t} is already in ${other.name}` }] : [];
  });
  if (details.length) throw conflict('Some towns are already in another active zone', details);
}

const money = (v: number | null | undefined) =>
  v === undefined ? undefined : v === null ? null : toDecimal(toCents(v));

export async function createZone(body: CreateZoneBody, ctx: RequestContext): Promise<AdminZoneDto> {
  return prisma.$transaction(async (tx) => {
    // One zone write at a time, so two overlapping zones cannot be saved together.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('delivery-zones'))`;
    await assertNoOverlap(tx, {
      county: body.county,
      towns: body.towns,
      isActive: body.isActive ?? true,
    });
    const last = await tx.deliveryZone.aggregate({ _max: { sortOrder: true } });
    const zone = await tx.deliveryZone.create({
      data: {
        ...body,
        fee: toDecimal(toCents(body.fee)),
        freeDeliveryThreshold: money(body.freeDeliveryThreshold),
        sortOrder: (last._max.sortOrder ?? -1) + 1,
      },
    });
    await audit(tx, ctx, {
      action: 'delivery_zone.create',
      entityType: 'DeliveryZone',
      entityId: zone.id,
      changes: { after: body },
    });
    return toAdminZoneDto(await getZoneRow(tx, zone.id));
  });
}

export async function updateZone(
  id: string,
  body: UpdateZoneBody,
  ctx: RequestContext,
): Promise<AdminZoneDto> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('delivery-zones'))`;
    const current = await getZoneRow(tx, id);
    const merged = {
      county: body.county ?? current.county,
      towns: body.towns ?? current.towns,
      isActive: body.isActive ?? current.isActive,
      min: body.estimatedDaysMin ?? current.estimatedDaysMin,
      max: body.estimatedDaysMax ?? current.estimatedDaysMax,
    };
    if (merged.min > merged.max) {
      throw badRequest('Invalid delivery days', [
        { path: 'estimatedDaysMax', message: 'Must be at least the minimum' },
      ]);
    }
    await assertNoOverlap(tx, merged, id);
    const data: Prisma.DeliveryZoneUpdateInput = {
      ...body,
      fee: body.fee === undefined ? undefined : toDecimal(toCents(body.fee)),
      freeDeliveryThreshold: money(body.freeDeliveryThreshold),
    };
    await tx.deliveryZone.update({ where: { id }, data });
    const changes = diff(
      current as unknown as Record<string, unknown>,
      data as Record<string, unknown>,
    );
    if (changes) {
      await audit(tx, ctx, {
        action: 'delivery_zone.update',
        entityType: 'DeliveryZone',
        entityId: id,
        changes: changes as unknown as Prisma.InputJsonValue,
      });
    }
    return toAdminZoneDto(await getZoneRow(tx, id));
  });
}

export async function reorderZones(
  body: ReorderZonesBody,
  ctx: RequestContext,
): Promise<AdminZoneDto[]> {
  await prisma.$transaction(async (tx) => {
    const all = await tx.deliveryZone.findMany({ select: { id: true } });
    const given = new Set(body.ids);
    if (
      given.size !== body.ids.length ||
      given.size !== all.length ||
      all.some((z) => !given.has(z.id))
    ) {
      throw badRequest('Send every delivery zone exactly once');
    }
    for (const [sortOrder, id] of body.ids.entries()) {
      await tx.deliveryZone.update({ where: { id }, data: { sortOrder } });
    }
    await audit(tx, ctx, {
      action: 'delivery_zone.reorder',
      entityType: 'DeliveryZone',
      changes: { ids: body.ids },
    });
  });
  return listZones();
}

/** Only zones no order has used: past orders keep their zone for reports. Deactivate the others. */
export async function deleteZone(id: string, ctx: RequestContext): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const zone = await getZoneRow(tx, id);
    if (zone._count.deliveries > 0) {
      throw conflict(
        `${zone.name} has ${zone._count.deliveries} order(s). Deactivate it instead, so past orders keep their zone.`,
      );
    }
    // Saved addresses simply lose their zone (they are re-matched at checkout).
    await tx.deliveryZone.delete({ where: { id } });
    await audit(tx, ctx, {
      action: 'delivery_zone.delete',
      entityType: 'DeliveryZone',
      entityId: id,
      changes: { before: { name: zone.name, county: zone.county } },
    });
  });
}

// ─── Admin: deliveries ───────────────────────────────────────────────────────

/** The usual path: PENDING → (SCHEDULED) → DISPATCHED → (IN_TRANSIT) → DELIVERED, with retries after FAILED. */
const FLOW: Record<DeliveryStatus, DeliveryStatus[]> = {
  PENDING: ['SCHEDULED', 'DISPATCHED'],
  SCHEDULED: ['PENDING', 'DISPATCHED'],
  DISPATCHED: ['IN_TRANSIT', 'DELIVERED', 'FAILED', 'RETURNED'],
  IN_TRANSIT: ['DELIVERED', 'FAILED', 'RETURNED'],
  FAILED: ['SCHEDULED', 'DISPATCHED', 'RETURNED'],
  DELIVERED: [],
  RETURNED: [],
};

const CLOSED_ORDER: OrderStatus[] = ['CANCELLED', 'REFUNDED'];
/** The goods have left the shop and have not reached the customer. */
const GOODS_OUT: DeliveryStatus[] = ['DISPATCHED', 'IN_TRANSIT', 'FAILED'];

export function nextDeliveryStatuses(
  d: { status: DeliveryStatus; method: 'DELIVERY' | 'PICKUP' },
  orderStatus: OrderStatus,
): DeliveryStatus[] {
  if (CLOSED_ORDER.includes(orderStatus)) {
    // Goods already out come back; nothing else happens to a cancelled order's delivery.
    return GOODS_OUT.includes(d.status) ? ['RETURNED'] : [];
  }
  // Pickup: the only step is the customer collecting it.
  if (d.method === 'PICKUP') return d.status === 'PENDING' ? ['DELIVERED'] : [];
  return FLOW[d.status];
}

const view = (d: DeliveryRow) => toDeliveryDto(d, nextDeliveryStatuses(d, d.order.status));

function deliveriesWhere(q: DeliveriesQuery): Prisma.DeliveryWhereInput {
  const and: Prisma.DeliveryWhereInput[] = [];
  if (q.q) {
    const digits = q.q.replace(/\D/g, '').replace(/^0/, '');
    and.push({
      OR: [
        { order: { orderNumber: { contains: q.q, mode: 'insensitive' } } },
        { order: { customerName: { contains: q.q, mode: 'insensitive' } } },
        { riderName: { contains: q.q, mode: 'insensitive' } },
        { trackingReference: { contains: q.q, mode: 'insensitive' } },
        ...(digits.length >= 4 ? [{ order: { customerPhone: { contains: digits } } }] : []),
      ],
    });
  }
  if (q.open) {
    // Work still to do: the same rule as nextDeliveryStatuses. A cancelled or refunded order's delivery is done
    // unless the goods are still out (sent out, on the way or failed): those must come back to the shop.
    and.push({
      OR: [
        {
          status: { notIn: ['DELIVERED', 'RETURNED'] },
          order: { status: { notIn: CLOSED_ORDER } },
        },
        { status: { in: GOODS_OUT }, order: { status: { in: CLOSED_ORDER } } },
      ],
    });
  }
  if (q.date) and.push({ estimatedDeliveryDate: nairobiDayRange(q.date) });
  return {
    AND: and,
    status: q.status?.length ? { in: q.status } : undefined,
    zoneId: q.zoneId,
    method: q.method,
  };
}

const SORT: Record<DeliveriesQuery['sort'], Prisma.DeliveryOrderByWithRelationInput[]> = {
  newest: [{ createdAt: 'desc' }],
  oldest: [{ createdAt: 'asc' }],
  estimated: [{ estimatedDeliveryDate: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }],
};

export async function listDeliveries(
  query: DeliveriesQuery,
): Promise<{ items: DeliveryDto[]; meta: PageMeta }> {
  const where = deliveriesWhere(query);
  const [rows, total] = await Promise.all([
    prisma.delivery.findMany({
      where,
      include: deliveryInclude,
      orderBy: SORT[query.sort],
      ...toSkipTake(query),
    }),
    prisma.delivery.count({ where }),
  ]);
  return { items: rows.map(view), meta: buildMeta(query, total) };
}

async function loadDelivery(tx: Tx, id: string): Promise<DeliveryRow> {
  const d = await tx.delivery.findUnique({ where: { id }, include: deliveryInclude });
  if (!d) throw notFound('Delivery');
  return d;
}

export async function getDelivery(id: string): Promise<DeliveryDto> {
  return view(await loadDelivery(prisma, id));
}

/** Locks the order first (the same lock order changes use), then reads the delivery. */
async function lockDelivery(tx: Tx, id: string) {
  const ref = await tx.delivery.findUnique({ where: { id }, select: { orderId: true } });
  if (!ref) throw notFound('Delivery');
  const order = await lockOrder(tx, ref.orderId);
  const delivery = await tx.delivery.findUniqueOrThrow({ where: { id } });
  return { order, delivery };
}

/** Rider, courier, tracking reference, date and internal notes. */
export async function updateDelivery(
  id: string,
  body: UpdateDeliveryBody,
  ctx: RequestContext,
): Promise<DeliveryDto> {
  return prisma.$transaction(async (tx) => {
    const { delivery } = await lockDelivery(tx, id);
    if (delivery.method === 'PICKUP' && (body.riderName || body.riderPhone || body.courierName)) {
      throw badRequest('Pickup orders have no rider or courier');
    }
    await tx.delivery.update({ where: { id }, data: body });
    const changes = diff(
      delivery as unknown as Record<string, unknown>,
      body as Record<string, unknown>,
    );
    if (changes) {
      await audit(tx, ctx, {
        action: 'delivery.update',
        entityType: 'Delivery',
        entityId: id,
        changes: changes as unknown as Prisma.InputJsonValue,
      });
    }
    return view(await loadDelivery(tx, id));
  });
}

/**
 * Moves a delivery on and keeps the order in step: dispatching ships the
 * order (it must be ready for dispatch), delivering completes it, a failed
 * attempt tells the customer. A returned parcel leaves the order as it is:
 * staff decide whether to cancel it (which restocks) or send it again.
 */
export async function updateDeliveryStatus(
  id: string,
  body: DeliveryStatusBody,
  ctx: RequestContext,
): Promise<DeliveryDto> {
  const to = body.status;
  const result = await prisma.$transaction(async (tx) => {
    const { order, delivery } = await lockDelivery(tx, id);
    const allowed = nextDeliveryStatuses(delivery, order.status);
    if (!allowed.includes(to)) {
      throw conflict(`A ${delivery.status} delivery cannot be moved to ${to}`, [
        { path: 'status', message: `Allowed: ${allowed.join(', ') || 'none'}` },
      ]);
    }
    const actor = { actorId: ctx.actorId ?? null, note: body.note };
    let orderChanged = false;
    if (to === 'DISPATCHED' || to === 'IN_TRANSIT' || to === 'DELIVERED') {
      const target = to === 'DELIVERED' ? 'DELIVERED' : 'SHIPPED';
      if (order.status !== target) {
        const ready =
          target === 'SHIPPED' ? ['READY_FOR_DISPATCH'] : ['READY_FOR_DISPATCH', 'SHIPPED'];
        if (!ready.includes(order.status)) {
          throw conflict(
            `Order ${order.orderNumber} is ${order.status}: mark it ready for dispatch first`,
          );
        }
        await applyStatusChange(tx, order, { ...actor, to: target });
        orderChanged = true;
      }
    }
    const now = new Date();
    await tx.delivery.update({
      where: { id },
      data: {
        status: to,
        dispatchedAt:
          to === 'DISPATCHED' || to === 'IN_TRANSIT' ? (delivery.dispatchedAt ?? now) : undefined,
        deliveredAt: to === 'DELIVERED' ? now : undefined,
      },
    });
    if (to === 'FAILED' && order.userId) {
      await tx.notification.create({
        data: {
          userId: order.userId,
          type: 'ORDER_STATUS',
          title: `Order ${order.orderNumber}: delivery attempt failed`,
          body:
            body.note ??
            'We could not deliver your order. We will contact you to arrange a new time.',
          link: `/account/orders/${order.orderNumber}`,
          data: { orderId: order.id, orderNumber: order.orderNumber, deliveryStatus: to },
        },
      });
    }
    await audit(tx, ctx, {
      action: 'delivery.status',
      entityType: 'Delivery',
      entityId: id,
      changes: {
        before: { status: delivery.status },
        after: { status: to, note: body.note ?? null },
      },
    });
    return { orderId: order.id, orderChanged };
  });

  // Customer emails go out after the commit.
  if (result.orderChanged || to === 'FAILED') {
    const [row, rules] = await Promise.all([
      loadOrder(prisma, { id: result.orderId }),
      loadStoreRules(),
    ]);
    if (result.orderChanged) emailStatus(row, rules);
    if (to === 'FAILED') {
      sendMailSafely(
        deliveryFailedEmail(customerView(row, rules), row.userId === null, body.note ?? null),
      );
    }
  }
  return getDelivery(id);
}
