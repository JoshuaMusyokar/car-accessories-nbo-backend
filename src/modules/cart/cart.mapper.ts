import type { Prisma } from '../../generated/prisma/client.ts';
import { fromCents } from '../../utils/money.ts';
import { stockStatus, toPricingDto, type StockStatus } from '../../utils/pricing.ts';
import { toImageDto, type ImageDto } from '../products/products.mapper.ts';

export const cartInclude = {
  coupon: true,
  items: {
    orderBy: { createdAt: 'asc' },
    include: {
      product: {
        include: {
          images: { orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }], take: 1 },
        },
      },
    },
  },
} satisfies Prisma.CartInclude;

export type CartRow = Prisma.CartGetPayload<{ include: typeof cartInclude }>;
type ItemRow = CartRow['items'][number];

/** Why a line cannot be bought as it is. Checkout is blocked until it is fixed. */
export type CartIssue = 'UNAVAILABLE' | 'OUT_OF_STOCK' | 'INSUFFICIENT_STOCK';

export interface CartItemDto {
  productId: string;
  slug: string;
  name: string;
  image: ImageDto | null;
  /** Price per unit now (sale price when on sale). */
  unitPrice: number;
  originalUnitPrice: number | null;
  onSale: boolean;
  quantity: number;
  /** unitPrice × quantity; 0 for lines that cannot be bought. */
  lineTotal: number;
  stockStatus: StockStatus;
  /** Most that can be ordered now (stock, capped at 99). 0 when unavailable. */
  maxQuantity: number;
  issue: CartIssue | null;
}

export interface CartCouponDto {
  code: string;
  description: string | null;
  type: 'PERCENTAGE' | 'FIXED_AMOUNT' | 'FREE_DELIVERY';
  /** False when the coupon no longer applies (e.g. subtotal below its minimum); see message. */
  valid: boolean;
  message: string | null;
  discount: number;
}

export interface CartDto {
  /**
   * Guests: keep this and send it as the `x-cart-token` header. Signed-in
   * customers get null: drop any stored token (the guest cart was merged).
   */
  cartToken: string | null;
  items: CartItemDto[];
  /** Units across lines, for the cart badge. */
  itemCount: number;
  subtotal: number;
  coupon: CartCouponDto | null;
  discountTotal: number;
  /** Subtotal minus discount. Delivery is added at checkout. */
  total: number;
  freeDelivery: boolean;
  freeDeliveryThreshold: number | null;
  /** "Spend KSh X more for free delivery"; null when not applicable. */
  amountToFreeDelivery: number | null;
  /** False while the cart is empty or any line has an issue. */
  canCheckout: boolean;
}

export interface LineContext {
  now: Date;
  lowStockDefault: number;
  maxQuantity: number;
  isVisible: (categoryId: string) => boolean;
}

export interface PricedLine {
  dto: CartItemDto;
  totalCents: number;
}

export function priceLine(item: ItemRow, ctx: LineContext): PricedLine {
  const p = item.product;
  const pricing = toPricingDto(p, ctx.now);
  const available = p.status === 'ACTIVE' && ctx.isVisible(p.categoryId);
  const stock = Math.max(p.stockQuantity, 0);
  const issue: CartIssue | null = !available
    ? 'UNAVAILABLE'
    : stock === 0
      ? 'OUT_OF_STOCK'
      : item.quantity > stock
        ? 'INSUFFICIENT_STOCK'
        : null;
  const unitCents = Math.round(pricing.price * 100);
  const totalCents = issue ? 0 : unitCents * item.quantity;
  const image = p.images[0];
  return {
    totalCents,
    dto: {
      productId: p.id,
      slug: p.slug,
      name: p.name,
      image: image ? toImageDto(image) : null,
      unitPrice: pricing.price,
      originalUnitPrice: pricing.originalPrice,
      onSale: pricing.onSale,
      quantity: item.quantity,
      lineTotal: fromCents(totalCents),
      stockStatus: stockStatus(stock, p.lowStockThreshold ?? ctx.lowStockDefault),
      maxQuantity: available ? Math.min(stock, ctx.maxQuantity) : 0,
      issue,
    },
  };
}
