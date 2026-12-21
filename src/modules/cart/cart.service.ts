import { CART } from '../../config/constants.ts';
import { prisma, type Db, type Tx } from '../../lib/prisma.ts';
import { badRequest, conflict, notFound } from '../../utils/api-error.ts';
import { fromCents, sumCents, toCents } from '../../utils/money.ts';
import { hashToken, randomToken } from '../../utils/tokens.ts';
import { loadCategoryIndex } from '../categories/categories.tree.ts';
import { customerRedemptions, evaluateCoupon, findCoupon } from '../coupons/coupons.rules.ts';
import { getLowStockDefault } from '../inventory/inventory.stock.ts';
import { cartInclude, priceLine, type CartDto, type CartRow } from './cart.mapper.ts';
import type { AddItemBody, ApplyCouponBody, SetQuantityBody } from './cart.schema.ts';

/** Who the cart belongs to: a signed-in shopper, or a guest holding a cart token. */
export interface CartOwner {
  userId: string | null;
  /** Raw token from the x-cart-token header, if any. */
  guestToken: string | null;
}

interface Resolved {
  cart: { id: string } | null;
  /** Raw token to hand back to a guest (null for signed-in shoppers). */
  token: string | null;
}

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const guestExpiry = () => new Date(Date.now() + CART.guestTtlMs);

/**
 * The customer's cart, created if missing. INSERT … ON CONFLICT DO NOTHING, so two
 * first requests at once never fail on the unique userId (which would abort the transaction).
 */
async function customerCart(tx: Tx, userId: string) {
  await tx.cart.createMany({ data: [{ userId }], skipDuplicates: true });
  return tx.cart.findUniqueOrThrow({ where: { userId }, include: { items: true } });
}

async function findGuestCart(db: Db, token: string | null) {
  if (!token || !TOKEN_PATTERN.test(token)) return null;
  return db.cart.findFirst({
    where: { guestToken: hashToken(token), userId: null, expiresAt: { gt: new Date() } },
    include: { items: true },
  });
}

/**
 * After sign-in, the guest cart joins the customer's cart: for a product in
 * both, the larger quantity wins (not the sum, so the same item added on two
 * devices is not doubled). The customer's own coupon wins over the guest's.
 */
async function mergeGuestCart(tx: Tx, userId: string, token: string): Promise<void> {
  const guest = await findGuestCart(tx, token);
  if (!guest) return;
  const cart = await customerCart(tx, userId);
  await lockCart(tx, cart.id);
  const existing = new Map(cart.items.map((i) => [i.productId, i.quantity]));
  for (const item of guest.items) {
    const current = existing.get(item.productId);
    if (current === undefined && existing.size >= CART.maxLines) continue;
    const quantity = Math.min(Math.max(current ?? 0, item.quantity), CART.maxQuantity);
    await tx.cartItem.upsert({
      where: { cartId_productId: { cartId: cart.id, productId: item.productId } },
      update: { quantity },
      create: { cartId: cart.id, productId: item.productId, quantity },
    });
    existing.set(item.productId, quantity);
  }
  if (!cart.couponId && guest.couponId) {
    await tx.cart.update({ where: { id: cart.id }, data: { couponId: guest.couponId } });
  }
  await tx.cart.delete({ where: { id: guest.id } });
}

async function resolve(tx: Tx, owner: CartOwner, create: boolean): Promise<Resolved> {
  if (owner.userId) {
    if (owner.guestToken) await mergeGuestCart(tx, owner.userId, owner.guestToken);
    const cart = create
      ? await customerCart(tx, owner.userId)
      : await tx.cart.findUnique({ where: { userId: owner.userId } });
    return { cart, token: null };
  }
  const guest = await findGuestCart(tx, owner.guestToken);
  if (guest) {
    if (create)
      await tx.cart.update({ where: { id: guest.id }, data: { expiresAt: guestExpiry() } });
    return { cart: guest, token: owner.guestToken };
  }
  if (!create) return { cart: null, token: null };
  const token = randomToken();
  const cart = await tx.cart.create({
    data: { guestToken: hashToken(token), expiresAt: guestExpiry() },
  });
  return { cart, token };
}

/** Serialises changes to one cart (two taps on "+" at once). */
async function lockCart(tx: Tx, cartId: string): Promise<void> {
  await tx.$queryRaw`SELECT "id" FROM "Cart" WHERE "id" = ${cartId} FOR UPDATE`;
}

async function freeDeliveryThreshold(db: Db): Promise<number | null> {
  const s = await db.storeSetting.findUnique({
    where: { id: 'default' },
    select: { freeDeliveryThreshold: true },
  });
  return s?.freeDeliveryThreshold == null ? null : toCents(s.freeDeliveryThreshold);
}

/** The cart with live prices, stock and coupon, as the shopper should see it now. */
async function buildDto(
  db: Db,
  cart: CartRow | null,
  token: string | null,
  userId: string | null,
): Promise<CartDto> {
  const [index, lowStockDefault, thresholdCents] = await Promise.all([
    loadCategoryIndex(db),
    getLowStockDefault(db),
    freeDeliveryThreshold(db),
  ]);
  const ctx = {
    now: new Date(),
    lowStockDefault,
    maxQuantity: CART.maxQuantity,
    isVisible: (id: string) => index.isVisible(id),
  };
  const lines = (cart?.items ?? []).map((item) => priceLine(item, ctx));
  const subtotalCents = sumCents(lines.map((l) => l.totalCents));

  let discountCents = 0;
  let couponFreeDelivery = false;
  let coupon: CartDto['coupon'] = null;
  if (cart?.coupon) {
    const c = cart.coupon;
    const result = evaluateCoupon(c, {
      subtotalCents,
      now: ctx.now,
      userId,
      customerRedemptions: await customerRedemptions(db, c.id, userId),
    });
    if (result.ok) {
      discountCents = result.discountCents;
      couponFreeDelivery = result.freeDelivery;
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

  const totalCents = subtotalCents - discountCents;
  const reachedThreshold =
    thresholdCents != null && subtotalCents > 0 && totalCents >= thresholdCents;
  const freeDelivery = couponFreeDelivery || reachedThreshold;
  const items = lines.map((l) => l.dto);
  return {
    cartToken: token,
    items,
    itemCount: items.reduce((n, i) => n + i.quantity, 0),
    subtotal: fromCents(subtotalCents),
    coupon,
    discountTotal: fromCents(discountCents),
    total: fromCents(totalCents),
    freeDelivery,
    freeDeliveryThreshold: thresholdCents == null ? null : fromCents(thresholdCents),
    amountToFreeDelivery:
      thresholdCents == null || freeDelivery
        ? null
        : fromCents(Math.max(thresholdCents - totalCents, 0)),
    canCheckout: items.length > 0 && items.every((i) => i.issue === null),
  };
}

async function load(db: Db, cartId: string): Promise<CartRow> {
  return db.cart.findUniqueOrThrow({ where: { id: cartId }, include: cartInclude });
}

export async function getCart(owner: CartOwner): Promise<CartDto> {
  return prisma.$transaction(async (tx) => {
    const { cart, token } = await resolve(tx, owner, false);
    return buildDto(tx, cart ? await load(tx, cart.id) : null, token, owner.userId);
  });
}

/** Runs a change on the shopper's cart (created on first use) and returns the updated cart. */
async function change(
  owner: CartOwner,
  fn: (tx: Tx, cartId: string) => Promise<void>,
): Promise<CartDto> {
  return prisma.$transaction(async (tx) => {
    const { cart, token } = await resolve(tx, owner, true);
    await lockCart(tx, cart!.id);
    await fn(tx, cart!.id);
    return buildDto(tx, await load(tx, cart!.id), token, owner.userId);
  });
}

/** The product must be on sale in the shop, and the quantity must be in stock. */
async function assertBuyable(tx: Tx, productId: string, quantity: number): Promise<void> {
  const product = await tx.product.findUnique({
    where: { id: productId },
    select: { status: true, categoryId: true, stockQuantity: true, name: true },
  });
  const index = product ? await loadCategoryIndex(tx) : null;
  if (!product || product.status !== 'ACTIVE' || !index?.isVisible(product.categoryId)) {
    throw notFound('Product');
  }
  if (product.stockQuantity <= 0) throw conflict(`${product.name} is out of stock`);
  if (quantity > product.stockQuantity) {
    throw conflict(`Only ${product.stockQuantity} of ${product.name} available`, [
      { path: 'quantity', message: `At most ${Math.min(product.stockQuantity, CART.maxQuantity)}` },
    ]);
  }
}

export function addItem(owner: CartOwner, body: AddItemBody): Promise<CartDto> {
  return change(owner, async (tx, cartId) => {
    const existing = await tx.cartItem.findUnique({
      where: { cartId_productId: { cartId, productId: body.productId } },
    });
    if (!existing && (await tx.cartItem.count({ where: { cartId } })) >= CART.maxLines) {
      throw badRequest(`A cart can hold up to ${CART.maxLines} different products`);
    }
    const quantity = (existing?.quantity ?? 0) + body.quantity;
    if (quantity > CART.maxQuantity) {
      throw badRequest(`You can order up to ${CART.maxQuantity} of one product`, [
        {
          path: 'quantity',
          message: `At most ${CART.maxQuantity - (existing?.quantity ?? 0)} more`,
        },
      ]);
    }
    await assertBuyable(tx, body.productId, quantity);
    await tx.cartItem.upsert({
      where: { cartId_productId: { cartId, productId: body.productId } },
      update: { quantity },
      create: { cartId, productId: body.productId, quantity },
    });
  });
}

export function setQuantity(
  owner: CartOwner,
  productId: string,
  body: SetQuantityBody,
): Promise<CartDto> {
  return change(owner, async (tx, cartId) => {
    const existing = await tx.cartItem.findUnique({
      where: { cartId_productId: { cartId, productId } },
    });
    if (!existing) throw notFound('Cart item');
    // Lowering the quantity is always allowed, so a shopper can fix a line that ran short.
    if (body.quantity > existing.quantity) await assertBuyable(tx, productId, body.quantity);
    await tx.cartItem.update({ where: { id: existing.id }, data: { quantity: body.quantity } });
  });
}

export function removeItem(owner: CartOwner, productId: string): Promise<CartDto> {
  return change(owner, async (tx, cartId) => {
    await tx.cartItem.deleteMany({ where: { cartId, productId } });
  });
}

export function clearCart(owner: CartOwner): Promise<CartDto> {
  return change(owner, async (tx, cartId) => {
    await tx.cartItem.deleteMany({ where: { cartId } });
    await tx.cart.update({ where: { id: cartId }, data: { couponId: null } });
  });
}

/**
 * Attaches a coupon if it applies to the cart right now. It stays attached
 * if the cart later changes; the cart then shows whether it still applies.
 */
export function applyCoupon(owner: CartOwner, body: ApplyCouponBody): Promise<CartDto> {
  return change(owner, async (tx, cartId) => {
    const coupon = await findCoupon(body.code, tx);
    if (!coupon)
      throw badRequest('This coupon code is not valid', [
        { path: 'code', message: 'Unknown code' },
      ]);
    const dto = await buildDto(tx, await load(tx, cartId), null, owner.userId);
    const result = evaluateCoupon(coupon, {
      subtotalCents: toCents(dto.subtotal),
      now: new Date(),
      userId: owner.userId,
      customerRedemptions: await customerRedemptions(tx, coupon.id, owner.userId),
    });
    if (!result.ok) throw badRequest(result.reason, [{ path: 'code', message: result.reason }]);
    await tx.cart.update({ where: { id: cartId }, data: { couponId: coupon.id } });
  });
}

export function removeCoupon(owner: CartOwner): Promise<CartDto> {
  return change(owner, async (tx, cartId) => {
    await tx.cart.update({ where: { id: cartId }, data: { couponId: null } });
  });
}

/** Daily: guest carts untouched for 30 days. */
export async function pruneExpiredCarts(): Promise<number> {
  const { count } = await prisma.cart.deleteMany({
    where: { userId: null, expiresAt: { lt: new Date() } },
  });
  return count;
}

/**
 * For checkout: the shopper's cart (a guest cart is merged first when a
 * customer also sends a cart token), locked for the rest of the transaction.
 * Null when there is no cart.
 */
export async function lockShopperCart(tx: Tx, owner: CartOwner): Promise<{ id: string } | null> {
  const { cart } = await resolve(tx, owner, false);
  if (!cart) return null;
  await lockCart(tx, cart.id);
  return { id: cart.id };
}

/** After an order is placed: empty the cart and drop its coupon (the cart itself stays). */
export async function emptyCart(tx: Tx, cartId: string): Promise<void> {
  await tx.cartItem.deleteMany({ where: { cartId } });
  await tx.cart.update({ where: { id: cartId }, data: { couponId: null } });
}

export { load as loadCartRow };
