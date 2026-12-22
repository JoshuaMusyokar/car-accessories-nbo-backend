import type { Address, DeliveryZone } from '../../generated/prisma/client.ts';
import { toZoneDto, type ZoneDto } from '../delivery/delivery.zones.ts';

export interface AddressDto {
  id: string;
  label: string | null;
  recipientName: string;
  phone: string;
  county: string;
  town: string;
  area: string | null;
  street: string | null;
  landmark: string | null;
  notes: string | null;
  isDefault: boolean;
  /** The delivery zone (fee, days); null when no active zone covers the address. */
  deliveryZone: ZoneDto | null;
}

export function toAddressDto(a: Address & { deliveryZone: DeliveryZone | null }): AddressDto {
  return {
    id: a.id,
    label: a.label,
    recipientName: a.recipientName,
    phone: a.phone,
    county: a.county,
    town: a.town,
    area: a.area,
    street: a.street,
    landmark: a.landmark,
    notes: a.notes,
    isDefault: a.isDefault,
    deliveryZone: a.deliveryZone?.isActive ? toZoneDto(a.deliveryZone) : null,
  };
}
