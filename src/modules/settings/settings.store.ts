import type { OrderStatus } from '../../generated/prisma/enums.ts';
import { prisma, type Db } from '../../lib/prisma.ts';
import { toCents } from '../../utils/money.ts';

/**
 * The store rules checkout and orders need, with safe defaults when the
 * settings row is missing (fresh databases, tests). The settings module
 * (Phase 9) edits the row; this only reads it.
 */
export interface StoreRules {
  storeName: string;
  paymentInstructions: string | null;
  allowGuestCheckout: boolean;
  pickupEnabled: boolean;
  pickupAddress: string | null;
  /** Store-wide free-delivery threshold in cents; a zone's own threshold takes precedence. */
  freeDeliveryThresholdCents: number | null;
  customerCancellableStatuses: OrderStatus[];
  /** Where new-order alerts go: orderAlertEmail, else the store email. */
  orderAlertEmail: string | null;
}

export async function loadStoreRules(db: Db = prisma): Promise<StoreRules> {
  const s = await db.storeSetting.findUnique({ where: { id: 'default' } });
  return {
    storeName: s?.storeName ?? 'Car Accessories NBO',
    paymentInstructions: s?.paymentInstructions ?? null,
    allowGuestCheckout: s?.allowGuestCheckout ?? true,
    pickupEnabled: s?.pickupEnabled ?? true,
    pickupAddress: s?.pickupAddress ?? null,
    freeDeliveryThresholdCents:
      s?.freeDeliveryThreshold == null ? null : toCents(s.freeDeliveryThreshold),
    customerCancellableStatuses: s?.customerCancellableStatuses ?? ['PENDING', 'CONFIRMED'],
    orderAlertEmail: s?.orderAlertEmail ?? s?.email ?? null,
  };
}
