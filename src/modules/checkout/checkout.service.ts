import { ADDRESSES, CART } from '../../config/constants.ts';
import type { DeliveryZone } from '../../generated/prisma/client.ts';
import type { DeliveryMethod } from '../../generated/prisma/enums.ts';
import type { RequestContext } from '../../lib/audit.ts';
import { logger } from '../../lib/logger.ts';
import { sendMailSafely } from '../../lib/mailer.ts';
import { prisma, type Tx } from '../../lib/prisma.ts';
import {
  ApiError,
  badRequest,
  conflict,
  unauthorized,
  type ErrorDetail,
} from '../../utils/api-error.ts';
import { formatKes, fromCents, sumCents, toCents, toDecimal } from '../../utils/money.ts';
import { nairobiDaysAhead } from '../../utils/dates.ts';
import { nextOrderNumber } from '../../utils/sequence.ts';
import { ownAddress } from '../addresses/addresses.service.ts';
import type { CartCouponDto, CartItemDto, CartRow, PricedLine } from '../cart/cart.mapper.ts';
import { priceLine } from '../cart/cart.mapper.ts';
import { emptyCart, loadCartRow, lockShopperCart, type CartOwner } from '../cart/cart.service.ts';
import { loadCategoryIndex } from '../categories/categories.tree.ts';
import { customerRedemptions, evaluateCoupon } from '../coupons/coupons.rules.ts';
import {
  activeZones,
  findActiveZone,
  matchZone,
  toZoneDto,
  zoneFeeCents,
  type ZoneDto,
} from '../delivery/delivery.zones.ts';
import {
  getLowStockDefault,
  notifyLowStock,
  recordStockChange,
  type StockMovement,
} from '../inventory/inventory.stock.ts';
import { newOrderAlertEmail, orderPlacedEmail } from '../orders/orders.emails.ts';
import { notifyNewOrder } from '../orders/orders.lifecycle.ts';
import type { AddressSnapshot, OrderDto } from '../orders/orders.mapper.ts';
import { customerView, loadOrder } from '../orders/orders.service.ts';
import { loadStoreRules, type StoreRules } from '../settings/settings.store.ts';
import type { PlaceOrderBody, QuoteBody } from './checkout.schema.ts';

// ─── Options ─────────────────────────────────────────────────────────────────

export interface CheckoutOptionsDto {
  allowGuestCheckout: boolean;
  pickupEnabled: boolean;
  pickupAddress: string | null;
  paymentInstructions: string | null;
  freeDeliveryThreshold: number | null;
  zones: ZoneDto[];
}

/** Everything the checkout screen needs before the shopper types anything: one request on mobile. */
export async function checkoutOptions(): Promise<CheckoutOptionsDto> {
  const [rules, zones] = await Promise.all([loadStoreRules(), activeZones()]);
  return {
    allowGuestCheckout: rules.allowGuestCheckout,
    pickupEnabled: rules.pickupEnabled,
    pickupAddress: rules.pickupAddress,
    paymentInstructions: rules.paymentInstructions,
    freeDeliveryThreshold:
      rules.freeDeliveryThresholdCents == null ? null : fromCents(rules.freeDeliveryThresholdCents),
    zones: zones.map(toZoneDto),
  };
}

// ─── Pricing (shared by quote and place) ─────────────────────────────────────

interface DeliveryInput {
  deliveryMethod: DeliveryMethod;
  addressId?: string;
  address?: Omit<AddressSnapshot, 'area' | 'street' | 'landmark' | 'notes'> &
    Partial<Pick<AddressSnapshot, 'area' | 'street' | 'landmark' | 'notes'>>;
  deliveryZoneId?: string;
}

interface Delivery {
  zone: DeliveryZone | null;
  address: AddressSnapshot | null;
}

function snapshot(a: NonNullable<DeliveryInput['address']>): AddressSnapshot {
  return {
    recipientName: a.recipientName,
    phone: a.phone,
    county: a.county,
    town: a.town,
    area: a.area ?? null,
    street: a.street ?? null,
    landmark: a.landmark ?? null,
    notes: a.notes ?? null,
  };
}

async function resolveDelivery(
  tx: Tx,
  userId: string | null,
  input: DeliveryInput,
  rules: StoreRules,
): Promise<Delivery> {
  if (input.deliveryMethod === 'PICKUP') {
    if (!rules.pickupEnabled) {
      throw badRequest('Pickup is not available. Choose delivery.', [
        { path: 'deliveryMethod', message: 'Pickup is not available' },
      ]);
    }
    return { zone: null, address: null };
  }
  let address: AddressSnapshot | null = null;
  let savedZone: DeliveryZone | null = null;
  if (input.addressId) {
    if (!userId) throw unauthorized('Sign in to use a saved address');
    const saved = await ownAddress(tx, userId, input.addressId);
    address = snapshot(saved);
    savedZone = saved.deliveryZone?.isActive ? saved.deliveryZone : null;
  } else if (input.address) {
    address = snapshot(input.address);
  }

  let zone: DeliveryZone | null;
  if (input.deliveryZoneId) {
    zone = await findActiveZone(tx, input.deliveryZoneId);
    if (!zone) {
      throw badRequest('Choose a delivery zone from the list', [
        { path: 'deliveryZoneId', message: 'Unknown or inactive zone' },
      ]);
    }
  } else {
    zone =
      savedZone ??
      (address ? matchZone(await activeZones(tx), address.county, address.town) : null);
  }
  return { zone, address };
}

interface Priced {
  cart: CartRow;
  lines: PricedLine[];
  subtotalCents: number;
  discountCents: number;
  coupon: CartCouponDto | null;
  feeCents: number | null;
  totalCents: number;
  problems: ErrorDetail[];
}

async function priceCheckout(
  tx: Tx,
  cart: CartRow,
  userId: string | null,
  method: DeliveryMethod,
  delivery: Delivery,
  rules: StoreRules,
): Promise<Priced> {
  const now = new Date();
  const [index, lowStockDefault] = await Promise.all([
    loadCategoryIndex(tx),
    getLowStockDefault(tx),
  ]);
  const lines = cart.items.map((item) =>
    priceLine(item, {
      now,
      lowStockDefault,
      maxQuantity: CART.maxQuantity,
      isVisible: (id) => index.isVisible(id),
    }),
  );
  const problems: ErrorDetail[] = [];
  if (!lines.length) problems.push({ path: 'cart', message: 'Your cart is empty' });
  for (const { dto } of lines) {
    if (dto.issue === 'UNAVAILABLE') {
      problems.push({
        path: `items.${dto.productId}`,
        message: `${dto.name} is no longer available`,
      });
    } else if (dto.issue === 'OUT_OF_STOCK') {
      problems.push({ path: `items.${dto.productId}`, message: `${dto.name} is out of stock` });
    } else if (dto.issue === 'INSUFFICIENT_STOCK') {
      problems.push({
        path: `items.${dto.productId}`,
        message: `Only ${dto.maxQuantity} of ${dto.name} available`,
      });
    }
  }
  const subtotalCents = sumCents(lines.map((l) => l.totalCents));

  let discountCents = 0;
  let freeDelivery = false;
  let coupon: CartCouponDto | null = null;
  if (cart.coupon) {
    const c = cart.coupon;
    const result = evaluateCoupon(c, {
      subtotalCents,
      now,
      userId,
      customerRedemptions: await customerRedemptions(tx, c.id, userId),
    });
    if (result.ok) {
      discountCents = result.discountCents;
      freeDelivery = result.freeDelivery;
    } else {
      problems.push({
        path: 'coupon',
        message: `Coupon ${c.code} no longer applies: ${result.reason}. Remove it to continue.`,
      });
    }
    coupon = {
      code: c.code,
      description: c.description,
      type: c.type,
      valid: result.ok,
      message: result.ok ? null : result.reason,
      discount: fromCents(discountCents),
    };
  }

  let feeCents: number | null = 0;
  if (method === 'DELIVERY') {
    if (!delivery.zone) {
      feeCents = null;
      problems.push({
        path: 'deliveryZoneId',
        message: delivery.address
          ? `We could not find a delivery zone for ${delivery.address.town}. Choose one, or pick up at the shop.`
          : 'Choose a delivery zone',
      });
    } else {
      feeCents = freeDelivery
        ? 0
        : zoneFeeCents(
            delivery.zone,
            subtotalCents - discountCents,
            rules.freeDeliveryThresholdCents,
          );
    }
  }
  const totalCents = subtotalCents - discountCents + (feeCents ?? 0);
  return { cart, lines, subtotalCents, discountCents, coupon, feeCents, totalCents, problems };
}

// ─── Quote ───────────────────────────────────────────────────────────────────

export interface QuoteDto {
  items: CartItemDto[];
  itemCount: number;
  subtotal: number;
  coupon: CartCouponDto | null;
  discountTotal: number;
  deliveryMethod: DeliveryMethod;
  deliveryZone: ZoneDto | null;
  /** Null until a delivery zone is known. */
  deliveryFee: number | null;
  total: number;
  paymentInstructions: string | null;
  /** What blocks the order, with the field or line to fix. */
  problems: ErrorDetail[];
  canPlaceOrder: boolean;
}

/** The order total as it would be placed now: prices, stock, coupon and delivery fee. */
export async function quote(owner: CartOwner, body: QuoteBody): Promise<QuoteDto> {
  const rules = await loadStoreRules();
  return prisma.$transaction(async (tx) => {
    const locked = await lockShopperCart(tx, owner);
    const cart: CartRow = locked
      ? await loadCartRow(tx, locked.id)
      : ({ items: [], coupon: null } as unknown as CartRow);
    const delivery = await resolveDelivery(tx, owner.userId, body, rules);
    const p = await priceCheckout(tx, cart, owner.userId, body.deliveryMethod, delivery, rules);
    if (!owner.userId && !rules.allowGuestCheckout) {
      p.problems.push({ path: 'account', message: 'Sign in to place an order' });
    }
    const items = p.lines.map((l) => l.dto);
    return {
      items,
      itemCount: items.reduce((n, i) => n + i.quantity, 0),
      subtotal: fromCents(p.subtotalCents),
      coupon: p.coupon,
      discountTotal: fromCents(p.discountCents),
      deliveryMethod: body.deliveryMethod,
      deliveryZone: delivery.zone ? toZoneDto(delivery.zone) : null,
      deliveryFee: p.feeCents == null ? null : fromCents(p.feeCents),
      total: fromCents(p.totalCents),
      paymentInstructions: rules.paymentInstructions,
      problems: p.problems,
      canPlaceOrder: p.problems.length === 0,
    };
  });
}

// ─── Place order ─────────────────────────────────────────────────────────────

export interface PlacedOrder {
  order: OrderDto;
  /** True when the Idempotency-Key matched an order already placed (a retry). */
  replayed: boolean;
}

interface Contact {
  name: string;
  email: string;
  phone: string;
}

async function resolveContact(
  tx: Tx,
  userId: string | null,
  body: PlaceOrderBody,
  delivery: Delivery,
): Promise<Contact> {
  const c = body.contact ?? {};
  const account = userId
    ? await tx.user.findUnique({
        where: { id: userId },
        select: { fullName: true, email: true, phone: true, status: true },
      })
    : null;
  if (userId && (!account || account.status !== 'ACTIVE')) {
    throw unauthorized('This account is not active');
  }
  const contact = {
    name: c.fullName ?? account?.fullName,
    email: c.email ?? account?.email,
    phone: c.phone ?? account?.phone ?? delivery.address?.phone,
  };
  const missing: ErrorDetail[] = [];
  if (!contact.name) missing.push({ path: 'contact.fullName', message: 'Enter your name' });
  if (!contact.email) missing.push({ path: 'contact.email', message: 'Enter your email' });
  if (!contact.phone) missing.push({ path: 'contact.phone', message: 'Enter your phone number' });
  if (missing.length) throw badRequest('Add your contact details', missing);
  return contact as Contact;
}

/** Locks the cart's products in id order (the same order as every other stock writer). */
async function lockProducts(tx: Tx, cartId: string): Promise<void> {
  const items = await tx.cartItem.findMany({ where: { cartId }, select: { productId: true } });
  const ids = items.map((i) => i.productId).sort();
  if (ids.length) {
    await tx.$queryRaw`SELECT "id" FROM "Product" WHERE "id" = ANY(${ids}) ORDER BY "id" FOR UPDATE`;
  }
}

/**
 * Places the order in one transaction: the cart and its products are locked,
 * prices, stock, coupon and delivery fee are re-checked, stock is taken
 * (never below zero), the coupon use is recorded, and the cart is emptied.
 * A repeated Idempotency-Key returns the order already placed.
 */
export async function placeOrder(
  owner: CartOwner,
  body: PlaceOrderBody,
  idempotencyKey: string,
  ctx: RequestContext,
): Promise<PlacedOrder> {
  const rules = await loadStoreRules();
  if (!owner.userId && !rules.allowGuestCheckout) throw unauthorized('Sign in to place an order');

  const result = await prisma.$transaction(async (tx) => {
    const locked = await lockShopperCart(tx, owner);

    // Checked after the cart lock: a retry waits for the first attempt, then finds its order.
    const existing = await tx.order.findUnique({
      where: { idempotencyKey },
      select: { id: true, userId: true },
    });
    if (existing) {
      if (existing.userId !== owner.userId) {
        throw conflict('This Idempotency-Key was already used. Send a new key for a new order.');
      }
      return { orderId: existing.id, replayed: true };
    }
    if (!locked) throw badRequest('Your cart is empty');

    await lockProducts(tx, locked.id);
    if (body.deliveryMethod === 'DELIVERY' && !body.addressId && !body.address) {
      throw badRequest('Enter a delivery address', [{ path: 'address', message: 'Required' }]);
    }
    const delivery = await resolveDelivery(tx, owner.userId, body, rules);
    const contact = await resolveContact(tx, owner.userId, body, delivery);

    // Re-read the cart's coupon under a lock so usage limits hold when two orders race for the last use.
    const cartCoupon = await tx.cart.findUniqueOrThrow({
      where: { id: locked.id },
      select: { couponId: true },
    });
    if (cartCoupon.couponId) {
      await tx.$queryRaw`SELECT "id" FROM "Coupon" WHERE "id" = ${cartCoupon.couponId} FOR UPDATE`;
    }
    const cart = await loadCartRow(tx, locked.id);
    const p = await priceCheckout(tx, cart, owner.userId, body.deliveryMethod, delivery, rules);
    if (p.problems.length) {
      const blocking = p.problems.find((x) => x.path === 'cart' || x.path === 'deliveryZoneId');
      if (blocking) throw badRequest(blocking.message, p.problems);
      throw conflict(
        'Some items in your cart changed. Review your cart and try again.',
        p.problems,
      );
    }
    if (body.expectedTotal !== undefined && toCents(body.expectedTotal) !== p.totalCents) {
      throw new ApiError(
        'CONFLICT',
        `Your total is now ${formatKes(p.totalCents)}. Check your order and try again.`,
        [{ path: 'expectedTotal', message: `New total: ${fromCents(p.totalCents)}` }],
      );
    }

    const orderNumber = await nextOrderNumber(tx);
    const order = await tx.order.create({
      data: {
        orderNumber,
        userId: owner.userId,
        customerName: contact.name,
        customerEmail: contact.email,
        customerPhone: contact.phone,
        subtotal: toDecimal(p.subtotalCents),
        discountTotal: toDecimal(p.discountCents),
        deliveryFee: toDecimal(p.feeCents ?? 0),
        totalAmount: toDecimal(p.totalCents),
        couponCode: p.coupon?.code ?? null,
        deliveryMethod: body.deliveryMethod,
        deliveryAddress: delivery.address ? { ...delivery.address } : undefined,
        customerNotes: body.customerNotes ?? null,
        idempotencyKey,
        items: {
          create: p.lines.map(({ dto, totalCents }) => ({
            productId: dto.productId,
            productName: dto.name,
            sku: cart.items.find((i) => i.productId === dto.productId)!.product.sku,
            imageUrl: dto.image?.thumbUrl ?? null,
            unitPrice: toDecimal(toCents(dto.unitPrice)),
            quantity: dto.quantity,
            subtotal: toDecimal(totalCents),
          })),
        },
        statusHistory: {
          create: { toStatus: 'PENDING', note: 'Order placed', changedById: owner.userId },
        },
        delivery: {
          create: {
            method: body.deliveryMethod,
            zoneId: delivery.zone?.id ?? null,
            // The latest day promised by the zone (a Nairobi date); staff can change it.
            estimatedDeliveryDate: delivery.zone
              ? nairobiDaysAhead(delivery.zone.estimatedDaysMax)
              : null,
          },
        },
      },
    });

    if (cart.coupon) {
      await tx.couponRedemption.create({
        data: {
          couponId: cart.coupon.id,
          orderId: order.id,
          userId: owner.userId,
          amount: toDecimal(p.discountCents),
        },
      });
      await tx.coupon.update({
        where: { id: cart.coupon.id },
        data: { usedCount: { increment: 1 } },
      });
    }

    // Take the stock. The products are locked, so the guard below cannot fail unless the cart lied.
    const lowStockDefault = await getLowStockDefault(tx);
    const movements: StockMovement[] = [];
    for (const item of cart.items) {
      const rows = await tx.$queryRaw<{ stockQuantity: number }[]>`
        UPDATE "Product"
        SET "stockQuantity" = "stockQuantity" - ${item.quantity},
            "soldCount" = "soldCount" + ${item.quantity},
            "updatedAt" = NOW()
        WHERE "id" = ${item.productId} AND "stockQuantity" >= ${item.quantity}
        RETURNING "stockQuantity"`;
      const after = rows[0]?.stockQuantity;
      if (after === undefined) throw conflict(`${item.product.name} just sold out`);
      await recordStockChange(tx, {
        productId: item.productId,
        type: 'SALE',
        quantityChange: -item.quantity,
        quantityAfter: after,
        orderId: order.id,
        createdById: owner.userId,
        reason: `Order ${orderNumber}`,
      });
      movements.push({
        productId: item.productId,
        name: item.product.name,
        sku: item.product.sku,
        before: after + item.quantity,
        after,
        threshold: item.product.lowStockThreshold ?? lowStockDefault,
      });
    }
    await notifyLowStock(tx, movements);

    if (owner.userId && body.saveAddress && body.address && !body.addressId) {
      const count = await tx.address.count({ where: { userId: owner.userId } });
      if (count < ADDRESSES.maxPerCustomer) {
        await tx.address.create({
          data: {
            ...delivery.address!,
            userId: owner.userId,
            deliveryZoneId: delivery.zone?.id ?? null,
            isDefault: count === 0,
          },
        });
      }
    }

    await emptyCart(tx, locked.id);
    await notifyNewOrder(
      tx,
      order,
      cart.items.reduce((n, i) => n + i.quantity, 0),
      delivery.address?.town ?? null,
    );
    return { orderId: order.id, replayed: false };
  });

  const row = await loadOrder(prisma, { id: result.orderId });
  const order = customerView(row, rules);
  if (!result.replayed) {
    logger.info(
      { orderId: row.id, orderNumber: row.orderNumber, total: order.total, ip: ctx.ip },
      'Order placed',
    );
    sendMailSafely(orderPlacedEmail(order, row.userId === null));
    if (rules.orderAlertEmail) sendMailSafely(newOrderAlertEmail(rules.orderAlertEmail, order));
  }
  return { order, replayed: result.replayed };
}
