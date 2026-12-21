import type { DeliveryZone, Prisma } from '../../generated/prisma/client.ts';
import type {
  DeliveryMethod,
  DeliveryStatus,
  OrderStatus,
  PaymentStatus,
} from '../../generated/prisma/enums.ts';
import { toMoney } from '../../utils/money.ts';
import type { AddressSnapshot } from '../orders/orders.mapper.ts';
import { toZoneDto, type ZoneDto } from './delivery.zones.ts';

export interface AdminZoneDto extends ZoneDto {
  isActive: boolean;
  sortOrder: number;
  /** Orders delivered (or to deliver) in this zone; a zone with orders cannot be deleted. */
  deliveryCount: number;
  addressCount: number;
  updatedAt: string;
}

export function toAdminZoneDto(
  z: DeliveryZone & { _count: { deliveries: number; addresses: number } },
): AdminZoneDto {
  return {
    ...toZoneDto(z),
    isActive: z.isActive,
    sortOrder: z.sortOrder,
    deliveryCount: z._count.deliveries,
    addressCount: z._count.addresses,
    updatedAt: z.updatedAt.toISOString(),
  };
}

export const deliveryInclude = {
  zone: true,
  order: {
    select: {
      id: true,
      orderNumber: true,
      status: true,
      paymentStatus: true,
      customerName: true,
      customerPhone: true,
      totalAmount: true,
      deliveryAddress: true,
      customerNotes: true,
      placedAt: true,
      userId: true,
      _count: { select: { items: true } },
    },
  },
} satisfies Prisma.DeliveryInclude;

export type DeliveryRow = Prisma.DeliveryGetPayload<{ include: typeof deliveryInclude }>;

/** One line of the dispatch board: who, where, what to collect, who is taking it. */
export interface DeliveryDto {
  id: string;
  method: DeliveryMethod;
  status: DeliveryStatus;
  /** Statuses the delivery may move to next. */
  nextStatuses: DeliveryStatus[];
  zone: { id: string; name: string } | null;
  courierName: string | null;
  riderName: string | null;
  riderPhone: string | null;
  trackingReference: string | null;
  estimatedDeliveryDate: string | null;
  dispatchedAt: string | null;
  deliveredAt: string | null;
  /** Internal. */
  notes: string | null;
  order: {
    id: string;
    orderNumber: string;
    status: OrderStatus;
    paymentStatus: PaymentStatus;
    customerName: string;
    customerPhone: string;
    total: number;
    /** What the rider collects on delivery (0 when paid, cancelled or refunded). */
    amountToCollect: number;
    lineCount: number;
    placedAt: string;
    customerNotes: string | null;
  };
  address: AddressSnapshot | null;
  updatedAt: string;
}

const iso = (d: Date | null) => (d ? d.toISOString() : null);

export function toDeliveryDto(d: DeliveryRow, nextStatuses: DeliveryStatus[]): DeliveryDto {
  const o = d.order;
  const total = toMoney(o.totalAmount) ?? 0;
  return {
    id: d.id,
    method: d.method,
    status: d.status,
    nextStatuses,
    zone: d.zone ? { id: d.zone.id, name: d.zone.name } : null,
    courierName: d.courierName,
    riderName: d.riderName,
    riderPhone: d.riderPhone,
    trackingReference: d.trackingReference,
    estimatedDeliveryDate: iso(d.estimatedDeliveryDate),
    dispatchedAt: iso(d.dispatchedAt),
    deliveredAt: iso(d.deliveredAt),
    notes: d.notes,
    order: {
      id: o.id,
      orderNumber: o.orderNumber,
      status: o.status,
      paymentStatus: o.paymentStatus,
      customerName: o.customerName,
      customerPhone: o.customerPhone,
      total,
      amountToCollect:
        o.paymentStatus === 'UNPAID' && o.status !== 'CANCELLED' && o.status !== 'REFUNDED'
          ? total
          : 0,
      lineCount: o._count.items,
      placedAt: o.placedAt.toISOString(),
      customerNotes: o.customerNotes,
    },
    address: (o.deliveryAddress as AddressSnapshot | null) ?? null,
    updatedAt: d.updatedAt.toISOString(),
  };
}
