import { Prisma } from '../../generated/prisma/client.ts';
import { badRequest } from '../../utils/api-error.ts';
import { nairobiDay, nairobiDayStart } from '../../utils/dates.ts';
import { fromCents, toCents } from '../../utils/money.ts';
import type { GroupBy, RangeQuery } from './reports.schema.ts';

const DAY_MS = 86_400_000;
const DEFAULT_DAYS = 30;
const MAX_DAYS = 366;

/** A resolved report window: Nairobi days [fromDay, toDay], and the UTC instants [start, end). */
export interface Range {
  fromDay: string;
  toDay: string;
  start: Date;
  end: Date;
}

export function resolveRange(query: RangeQuery, now: Date = new Date()): Range {
  const toDay = query.to ?? nairobiDay(now);
  const end = new Date(nairobiDayStart(toDay).getTime() + DAY_MS);
  const fromDay = query.from ?? nairobiDay(new Date(end.getTime() - DEFAULT_DAYS * DAY_MS));
  const start = nairobiDayStart(fromDay);
  if (start >= end) throw badRequest('`from` must be on or before `to`.');
  if (end.getTime() - start.getTime() > MAX_DAYS * DAY_MS) {
    throw badRequest(`A report covers at most ${MAX_DAYS} days.`);
  }
  return { fromDay, toDay, start, end };
}

/** A UTC timestamp column as Nairobi local time. */
export const local = (column: string) =>
  Prisma.sql`((${Prisma.raw(column)} AT TIME ZONE 'UTC') AT TIME ZONE 'Africa/Nairobi')`;

/** The Nairobi day/week/month a column falls in, as a date. */
export const bucket = (unit: GroupBy, column: string) =>
  Prisma.sql`date_trunc(${unit}, ${local(column)})::date`;

/** Every period between two Nairobi days, so empty days still appear in charts. */
export const periods = (unit: GroupBy, range: Range) => Prisma.sql`
  SELECT generate_series(
    date_trunc(${unit}, ${range.fromDay}::date::timestamp),
    ${range.toDay}::date::timestamp,
    (${`1 ${unit}`})::interval
  )::date AS period`;

/** Orders that count as sales: not cancelled and not refunded. */
export const SOLD = Prisma.sql`"status" NOT IN ('CANCELLED', 'REFUNDED')`;

/** Decimal from SQL → KES number via integer cents. */
export const kes = (v: unknown): number => fromCents(toCents(String(v ?? 0)));
export const int = (v: unknown): number => Number(v ?? 0);
