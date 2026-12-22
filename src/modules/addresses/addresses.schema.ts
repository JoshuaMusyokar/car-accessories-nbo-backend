import { z } from 'zod';
import { nullableText } from '../../utils/zod.ts';
import { fullName, phone } from '../auth/auth.schema.ts';
import { entityId } from '../categories/categories.schema.ts';

/** The fields of a Kenyan delivery address, as typed on a phone. */
export const addressFields = {
  recipientName: fullName,
  phone,
  county: z.string().trim().min(2, 'Enter the county').max(60),
  /** Town or city, e.g. Nairobi, Thika, Kisumu. */
  town: z.string().trim().min(2, 'Enter the town').max(80),
  /** Estate / neighbourhood, e.g. Kilimani. */
  area: nullableText(120).optional(),
  /** Street, building, house number. */
  street: nullableText(160).optional(),
  landmark: nullableText(160).optional(),
  /** Directions for the rider. */
  notes: nullableText(300).optional(),
};

const bookFields = {
  ...addressFields,
  /** "Home", "Office". */
  label: nullableText(40).optional(),
  /** A zone the customer picked; when absent the zone is matched from county and town. */
  deliveryZoneId: entityId.nullable().optional(),
  isDefault: z.boolean().optional(),
};

export const createAddressBody = z.object(bookFields).strict();

export const updateAddressBody = z
  .object(bookFields)
  .partial()
  .strict()
  .refine((b) => Object.values(b).some((v) => v !== undefined), 'Nothing to update');

export type CreateAddressBody = z.infer<typeof createAddressBody>;
export type UpdateAddressBody = z.infer<typeof updateAddressBody>;
/** An address typed at checkout (not saved unless asked). */
export const inlineAddress = z.object(addressFields).strict();
export type InlineAddress = z.infer<typeof inlineAddress>;
