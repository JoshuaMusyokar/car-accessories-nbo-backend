import { APP_NAME, LINK_PATHS } from '../../config/constants.ts';
import { urls } from '../../config/env.ts';
import { emailLayout } from '../../lib/email-layout.ts';
import type { MailMessage } from '../../lib/mailer.ts';
import { formatKes, toCents } from '../../utils/money.ts';
import type { OrderDto } from './orders.mapper.ts';
import { STATUS_MESSAGES } from './orders.lifecycle.ts';

const kes = (amount: number) => formatKes(toCents(amount));

/** Customers open the order in their account; guests through the tracking page. */
export function customerOrderUrl(orderNumber: string, isGuest: boolean): string {
  return isGuest
    ? `${urls.storefront}${LINK_PATHS.trackOrder}?number=${encodeURIComponent(orderNumber)}`
    : `${urls.storefront}${LINK_PATHS.accountOrders}/${encodeURIComponent(orderNumber)}`;
}

function summaryLines(o: OrderDto): string[] {
  const lines = o.items.map((i) => `${i.quantity} × ${i.name} — ${kes(i.subtotal)}`);
  lines.push(`Subtotal: ${kes(o.subtotal)}`);
  if (o.discountTotal > 0)
    lines.push(`Discount (${o.couponCode ?? 'coupon'}): −${kes(o.discountTotal)}`);
  lines.push(
    o.deliveryMethod === 'PICKUP'
      ? 'Pickup at the shop'
      : `Delivery: ${o.deliveryFee === 0 ? 'Free' : kes(o.deliveryFee)}`,
  );
  lines.push(`Total: ${kes(o.total)}`);
  return lines;
}

function deliveryLine(o: OrderDto): string {
  const a = o.deliveryAddress;
  if (o.deliveryMethod === 'PICKUP' || !a) return 'You will collect this order from the shop.';
  const place = [a.street, a.area, a.town, a.county].filter(Boolean).join(', ');
  return `Deliver to ${a.recipientName} (${a.phone}), ${place}.`;
}

export function orderPlacedEmail(o: OrderDto, isGuest: boolean): MailMessage {
  return emailLayout(
    o.customer.email,
    `Order ${o.orderNumber} received – ${APP_NAME}`,
    [
      `Hi ${o.customer.name},`,
      `Thank you! We have received your order ${o.orderNumber} and will confirm it shortly.`,
      ...summaryLines(o),
      deliveryLine(o),
      ...(o.paymentInstructions ? [`How to pay: ${o.paymentInstructions}`] : []),
    ],
    { label: 'View your order', url: customerOrderUrl(o.orderNumber, isGuest) },
    isGuest
      ? 'To check on your order, use your order number and the phone number you gave us.'
      : 'You can follow this order in your account.',
  );
}

export function orderStatusEmail(o: OrderDto, isGuest: boolean): MailMessage | null {
  const message = STATUS_MESSAGES[o.status];
  if (!message) return null;
  const latest = o.timeline.at(-1)?.note;
  return emailLayout(
    o.customer.email,
    `Order ${o.orderNumber} ${message.title} – ${APP_NAME}`,
    [
      `Hi ${o.customer.name},`,
      message.body(o),
      ...(latest ? [latest] : []),
      ...(o.status === 'SHIPPED' && o.delivery?.trackingReference
        ? [`Tracking reference: ${o.delivery.trackingReference}`]
        : []),
      ...(o.status === 'SHIPPED' && o.delivery?.riderName
        ? [
            `Your rider: ${o.delivery.riderName}${o.delivery.riderPhone ? ` (${o.delivery.riderPhone})` : ''}`,
          ]
        : []),
    ],
    { label: 'View your order', url: customerOrderUrl(o.orderNumber, isGuest) },
    'Questions about your order? Reply to this email or call us.',
  );
}

export function newOrderAlertEmail(to: string, o: OrderDto): MailMessage {
  return emailLayout(
    to,
    `New order ${o.orderNumber} – ${kes(o.total)}`,
    [
      `${o.customer.name} (${o.customer.phone}) placed order ${o.orderNumber}.`,
      ...summaryLines(o),
      deliveryLine(o),
      ...(o.customerNotes ? [`Customer note: ${o.customerNotes}`] : []),
    ],
    { label: 'Open in the admin', url: `${urls.admin}/orders/${o.id}` },
    'Payment is collected directly: mark the order paid in the admin once received.',
  );
}

export function deliveryFailedEmail(
  o: OrderDto,
  isGuest: boolean,
  note: string | null,
): MailMessage {
  return emailLayout(
    o.customer.email,
    `We could not deliver order ${o.orderNumber} – ${APP_NAME}`,
    [
      `Hi ${o.customer.name},`,
      'Our rider was not able to deliver your order today. We will contact you to arrange a new time.',
      ...(note ? [note] : []),
    ],
    { label: 'View your order', url: customerOrderUrl(o.orderNumber, isGuest) },
    'You can also reply to this email or call us to reschedule.',
  );
}
