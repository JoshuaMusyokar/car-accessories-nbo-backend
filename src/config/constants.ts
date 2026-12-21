export const APP_NAME = 'Car Accessories NBO';
export const API_PREFIX = '/api/v1';

/** All prices are stored and charged in Kenyan shillings. */
export const CURRENCY = 'KES';

/** East Africa Time (UTC+3, no daylight saving), used for reports and "today". */
export const BUSINESS_TIMEZONE = 'Africa/Nairobi';
/** Nairobi has no daylight saving, so a fixed offset is exact. */
export const BUSINESS_UTC_OFFSET_HOURS = 3;

/** Order numbers look like CAN-2612-00042. */
export const ORDER_NUMBER_PREFIX = 'CAN';

export const PAGINATION = {
  /** Divisible by 2, 3 and 4 so product grids fill every row on phone, tablet and desktop. */
  defaultLimit: 24,
  maxLimit: 100,
} as const;

/**
 * Per-IP limits. Kenyan mobile networks put many customers behind one public
 * IP (carrier-grade NAT), so the global limit is deliberately generous;
 * sensitive endpoints (login, checkout) get their own stricter limits.
 */
export const RATE_LIMITS = {
  global: { windowMs: 60_000, limit: 300 },
} as const;

export const CACHE_HEADERS = {
  /** Catalogue reads: short browser cache, longer stale-while-revalidate for CDNs. */
  public: 'public, max-age=60, stale-while-revalidate=300',
  /** Anything personal or administrative. */
  private: 'no-store',
} as const;

export const BODY_LIMIT = '1mb';
