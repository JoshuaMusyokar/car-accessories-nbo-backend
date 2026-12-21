import { createApiRouter, type ApiRouter } from '../../lib/api-router.ts';
import { requireShopper } from '../../middleware/auth.ts';
import { idParam } from '../../utils/zod.ts';
import * as controller from './addresses.controller.ts';
import { createAddressBody, updateAddressBody } from './addresses.schema.ts';

/** /api/v1/account/addresses: the signed-in customer's address book. */
export function addressesRoutes(): ApiRouter {
  const r = createApiRouter({ path: '/account/addresses', tag: 'Account', secured: true });
  const guard = requireShopper;

  r.get('/', { summary: 'My addresses (default first)', guard }, controller.list);
  r.get('/:id', { summary: 'One of my addresses', params: idParam, guard }, controller.get);
  r.post(
    '/',
    {
      summary: 'Save an address',
      description:
        'The first address becomes the default. The delivery zone is matched from county and town unless `deliveryZoneId` is given. Up to 10 addresses.',
      body: createAddressBody,
      status: 201,
      guard,
    },
    controller.create,
  );
  r.patch(
    '/:id',
    {
      summary: 'Edit an address',
      description: 'Send `isDefault: true` to make it the default.',
      params: idParam,
      body: updateAddressBody,
      guard,
    },
    controller.update,
  );
  r.delete(
    '/:id',
    {
      summary: 'Delete an address',
      description: 'Deleting the default makes the most recent other address the default.',
      params: idParam,
      status: 204,
      guard,
    },
    controller.remove,
  );
  return r;
}
