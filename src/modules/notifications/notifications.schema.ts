import { type z } from 'zod';
import { paginationQuery } from '../../utils/pagination.ts';
import { queryBoolean } from '../../utils/zod.ts';

export const listNotificationsQuery = paginationQuery.extend({
  /** Only unread ones. */
  unread: queryBoolean.optional(),
});

export type ListNotificationsQuery = z.infer<typeof listNotificationsQuery>;
