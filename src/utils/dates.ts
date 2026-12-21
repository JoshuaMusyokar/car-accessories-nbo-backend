import { BUSINESS_UTC_OFFSET_HOURS } from '../config/constants.ts';

const DAY_MS = 86_400_000;

/** Start of a Nairobi calendar day given as YYYY-MM-DD. */
export function nairobiDayStart(day: string): Date {
  return new Date(`${day}T00:00:00+03:00`);
}

/** The Nairobi calendar day (YYYY-MM-DD) of an instant. */
export function nairobiDay(at: Date = new Date()): string {
  return new Date(at.getTime() + BUSINESS_UTC_OFFSET_HOURS * 3_600_000).toISOString().slice(0, 10);
}

/** Start of the Nairobi day `days` after the day of `at`. */
export function nairobiDaysAhead(days: number, at: Date = new Date()): Date {
  return new Date(nairobiDayStart(nairobiDay(at)).getTime() + days * DAY_MS);
}

/** [start, end) of a Nairobi day, for date filters. */
export function nairobiDayRange(day: string): { gte: Date; lt: Date } {
  const gte = nairobiDayStart(day);
  return { gte, lt: new Date(gte.getTime() + DAY_MS) };
}
