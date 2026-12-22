import type { Prisma } from '../../generated/prisma/client.ts';
import type {
  DeliveryMethod,
  DeliveryStatus,
  OrderStatus,
  PaymentStatus,
} from '../../generated/prisma/enums.ts';
import { toMoney } from '../../utils/money.ts';

export const orderInclude = {
  items: {
    orderBy: { id: 'asc' },
    include: { product: { select: { slug: true, status: true } } },
  },
  statusHistory: {
    orderBy: { createdAt: 'asc' },
    include: { changedBy: { select: { id: true, fullName: true } } },
  },
  delivery: { include: { zone: true } },
} satisfies Prisma.OrderInclude;

export type OrderRow = Prisma.OrderGetPayload<{ include: typeof orderInclude }>;

/** Snapshot taken at checkout; later edits to the address book do not change it. */
export interface AddressSnapshot {
  recipientName: string;
  phone: string;
  county: string;
  town: string;
  area: string | null;
  street: string | null;
  landmark: string | null;
  notes: string | null;
}

export interface OrderItemDto {
  /** Null when the product has since been deleted. */
  productId: string | null;
  /** Null when the product is no longer on the shop (no link to show). */
  slug: string | null;
  name: string;
  sku: string;
  /** 400 px image from the time of the order. */
  imageUrl: string | null;
  unitPrice: number;
  quantity: number;
  subtotal: number;
}

export interface TimelineEntryDto {
  status: OrderStatus;
  /** Shown to the customer. */
  note: string | null;
  at: string;
}

export interface OrderDeliveryDto {
  status: DeliveryStatus;
  zoneName: string | null;
  estimatedDaysMin: number | null;
  estimatedDaysMax: number | null;
  courierName: string | null;
  /** Rider name and phone, shown only while the order is on its way. */
  riderName: string | null;
  riderPhone: string | null;
  trackingReference: string | null;
  estimatedDeliveryDate: string | null;
  dispatchedAt: string | null;
  deliveredAt: string | null;
}

/** What the customer sees (account order page, guest tracking, checkout confirmation). */
export interface OrderDto {
  id: string;
  orderNumber: string;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  placedAt: string;
  items: OrderItemDto[];
  itemCount: number;
  subtotal: number;
  discountTotal: number;
  deliveryFee: number;
  total: number;
  couponCode: string | null;
  deliveryMethod: DeliveryMethod;
  deliveryAddress: AddressSnapshot | null;
  delivery: OrderDeliveryDto | null;
  customer: { name: string; email: string; phone: string };
  customerNotes: string | null;
  timeline: TimelineEntryDto[];
  cancelledAt: string | null;
  deliveredAt: string | null;
  /** Whether the customer may still cancel from their account. */
  canCancel: boolean;
  /** How to pay (from store settings); display text only, there is no online payment. */
  paymentInstructions: string | null;
}

export interface AdminOrderDto extends Omit<OrderDto, 'timeline' | 'canCancel'> {
  userId: string | null;
  paymentReference: string | null;
  paidAt: string | null;
  adminNotes: string | null;
  stockReleasedAt: string | null;
  timeline: (TimelineEntryDto & {
    fromStatus: OrderStatus | null;
    changedBy: { id: string; fullName: string } | null;
  })[];
  /** Statuses this order may move to next. */
  nextStatuses: OrderStatus[];
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const money = (d: Prisma.Decimal) => toMoney(d) ?? 0;

function itemDto(i: OrderRow['items'][number]): OrderItemDto {
  return {
    productId: i.productId,
    slug: i.product?.status === 'ACTIVE' ? i.product.slug : null,
    name: i.productName,
    sku: i.sku,
    imageUrl: i.imageUrl,
    unitPrice: money(i.unitPrice),
    quantity: i.quantity,
    subtotal: money(i.subtotal),
  };
}

function deliveryDto(o: OrderRow): OrderDeliveryDto | null {
  const d = o.delivery;
  if (!d) return null;
  const onTheWay = d.status === 'DISPATCHED' || d.status === 'IN_TRANSIT';
  return {
    status: d.status,
    zoneName: d.zone?.name ?? null,
    estimatedDaysMin: d.zone?.estimatedDaysMin ?? null,
    estimatedDaysMax: d.zone?.estimatedDaysMax ?? null,
    courierName: d.courierName,
    riderName: onTheWay ? d.riderName : null,
    riderPhone: onTheWay ? d.riderPhone : null,
    trackingReference: d.trackingReference,
    estimatedDeliveryDate: iso(d.estimatedDeliveryDate),
    dispatchedAt: iso(d.dispatchedAt),
    deliveredAt: iso(d.deliveredAt),
  };
}

function base(o: OrderRow, paymentInstructions: string | null) {
  return {
    id: o.id,
    orderNumber: o.orderNumber,
    status: o.status,
    paymentStatus: o.paymentStatus,
    placedAt: o.placedAt.toISOString(),
    items: o.items.map(itemDto),
    itemCount: o.items.reduce((n, i) => n + i.quantity, 0),
    subtotal: money(o.subtotal),
    discountTotal: money(o.discountTotal),
    deliveryFee: money(o.deliveryFee),
    total: money(o.totalAmount),
    couponCode: o.couponCode,
    deliveryMethod: o.deliveryMethod,
    deliveryAddress: (o.deliveryAddress as AddressSnapshot | null) ?? null,
    delivery: deliveryDto(o),
    customer: { name: o.customerName, email: o.customerEmail, phone: o.customerPhone },
    customerNotes: o.customerNotes,
    cancelledAt: iso(o.cancelledAt),
    deliveredAt: iso(o.deliveredAt),
    paymentInstructions,
  };
}

export function toOrderDto(
  o: OrderRow,
  opts: { canCancel: boolean; paymentInstructions: string | null },
): OrderDto {
  return {
    ...base(o, opts.paymentInstructions),
    timeline: o.statusHistory.map((h) => ({
      status: h.toStatus,
      note: h.note,
      at: h.createdAt.toISOString(),
    })),
    canCancel: opts.canCancel,
  };
}

export function toAdminOrderDto(
  o: OrderRow,
  opts: { paymentInstructions: string | null; nextStatuses: OrderStatus[] },
): AdminOrderDto {
  return {
    ...base(o, opts.paymentInstructions),
    userId: o.userId,
    paymentReference: o.paymentReference,
    paidAt: iso(o.paidAt),
    adminNotes: o.adminNotes,
    stockReleasedAt: iso(o.stockReleasedAt),
    timeline: o.statusHistory.map((h) => ({
      status: h.toStatus,
      fromStatus: h.fromStatus,
      note: h.note,
      at: h.createdAt.toISOString(),
      changedBy: h.changedBy,
    })),
    nextStatuses: opts.nextStatuses,
  };
}

export const orderListInclude = {
  items: { orderBy: { id: 'asc' }, select: { productName: true, imageUrl: true, quantity: true } },
  delivery: { select: { status: true, zone: { select: { name: true } } } },
} satisfies Prisma.OrderInclude;

export type OrderListRow = Prisma.OrderGetPayload<{ include: typeof orderListInclude }>;

/** A lean row for "My orders" on a phone: one thumbnail, the first item's name and totals. */
export interface OrderSummaryDto {
  orderNumber: string;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  placedAt: string;
  total: number;
  itemCount: number;
  firstItemName: string | null;
  imageUrl: string | null;
}

export function toOrderSummary(o: OrderListRow): OrderSummaryDto {
  const first = o.items[0];
  return {
    orderNumber: o.orderNumber,
    status: o.status,
    paymentStatus: o.paymentStatus,
    placedAt: o.placedAt.toISOString(),
    total: money(o.totalAmount),
    itemCount: o.items.reduce((n, i) => n + i.quantity, 0),
    firstItemName: first?.productName ?? null,
    imageUrl: first?.imageUrl ?? null,
  };
}

export interface AdminOrderRowDto extends OrderSummaryDto {
  id: string;
  customerName: string;
  customerPhone: string;
  deliveryMethod: DeliveryMethod;
  zoneName: string | null;
  deliveryStatus: DeliveryStatus | null;
  /** Guest orders have no account. */
  isGuest: boolean;
}

export function toAdminOrderRow(o: OrderListRow): AdminOrderRowDto {
  return {
    ...toOrderSummary(o),
    id: o.id,
    customerName: o.customerName,
    customerPhone: o.customerPhone,
    deliveryMethod: o.deliveryMethod,
    zoneName: o.delivery?.zone?.name ?? null,
    deliveryStatus: o.delivery?.status ?? null,
    isGuest: o.userId === null,
  };
}
