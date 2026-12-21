import { z } from 'zod';
import { moneyField, nullableText } from '../../utils/zod.ts';
import { inlineAddress } from '../addresses/addresses.schema.ts';
import { email, fullName, phone } from '../auth/auth.schema.ts';
import { entityId } from '../categories/categories.schema.ts';
import { deliveryMethod } from '../orders/orders.schema.ts';

export const quoteBody = z
  .object({
    deliveryMethod: deliveryMethod.default('DELIVERY'),
    /** A saved address (signed-in customers); its zone sets the fee. */
    addressId: entityId.optional(),
    /** The zone picked from GET /checkout/options; overrides the address's zone. */
    deliveryZoneId: entityId.optional(),
  })
  .strict();

export const placeOrderBody = z
  .object({
    deliveryMethod: deliveryMethod.default('DELIVERY'),
    /** Delivery to a saved address (signed-in customers)… */
    addressId: entityId.optional(),
    /** …or to an address typed at checkout. Ignored for pickup. */
    address: inlineAddress.optional(),
    deliveryZoneId: entityId.optional(),
    /** Signed-in customers: also save the typed address to their address book. */
    saveAddress: z.boolean().optional(),
    /** Required for guests. Customers default to their account details. */
    contact: z.object({ fullName, email, phone }).partial().strict().optional(),
    customerNotes: nullableText(500).optional(),
    /**
     * The total the shopper saw. If prices, stock or fees changed since, the
     * order is refused (409) with the new total instead of charging a surprise.
     */
    expectedTotal: moneyField.optional(),
  })
  .strict()
  .superRefine((b, ctx) => {
    if (b.deliveryMethod !== 'DELIVERY') return;
    if (b.addressId && b.address) {
      ctx.addIssue({
        code: 'custom',
        path: ['address'],
        message: 'Send addressId or address, not both',
      });
    } else if (!b.addressId && !b.address) {
      ctx.addIssue({ code: 'custom', path: ['address'], message: 'Enter a delivery address' });
    }
  });

export type QuoteBody = z.infer<typeof quoteBody>;
export type PlaceOrderBody = z.infer<typeof placeOrderBody>;
