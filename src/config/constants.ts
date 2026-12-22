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
  /** Per IP + account: one person guessing a password, without locking out a shared IP. */
  login: { windowMs: 15 * 60_000, limit: 10 },
  /** Per IP, all accounts: a shared mobile IP has many honest users, so this is loose. */
  loginIp: { windowMs: 15 * 60_000, limit: 100 },
  register: { windowMs: 60 * 60_000, limit: 20 },
  /** Forgot password / resend verification, per IP + email. */
  accountEmail: { windowMs: 15 * 60_000, limit: 5 },
  /** Coupon code attempts, per IP: stops guessing codes without bothering real shoppers. */
  coupon: { windowMs: 15 * 60_000, limit: 20 },
  /** Placing orders, per IP: generous for shared mobile IPs, stops scripted order spam. */
  checkout: { windowMs: 15 * 60_000, limit: 30 },
  /** Guest order lookups by order number + phone, per IP: stops guessing order numbers. */
  orderTrack: { windowMs: 15 * 60_000, limit: 20 },
  /** Writing or editing reviews, per IP: each new review notifies the stock team. */
  reviews: { windowMs: 60 * 60_000, limit: 20 },
} as const;

export const CACHE_HEADERS = {
  /** Catalogue reads: short browser cache, longer stale-while-revalidate for CDNs. */
  public: 'public, max-age=60, stale-while-revalidate=300',
  /** Anything personal or administrative. */
  private: 'no-store',
} as const;

export const BODY_LIMIT = '1mb';

export const AUTH = {
  bcryptCost: 12,
  passwordMinLength: 8,
  /** Refresh cookies: one per app, each only sent to its own auth paths. */
  cookies: {
    STOREFRONT: { name: 'can_rt', path: '/api/v1/auth' },
    ADMIN: { name: 'can_admin_rt', path: '/api/v1/admin/auth' },
  },
  /**
   * A just-rotated refresh token may be presented again for a few seconds
   * (two tabs refreshing at once); after that a reuse means theft.
   */
  refreshReuseGraceMs: 10_000,
  emailVerificationTtlMs: 48 * 60 * 60_000,
  passwordResetTtlMs: 60 * 60_000,
  staffInviteTtlMs: 72 * 60 * 60_000,
} as const;

/** Storefront pages that consume emailed links. */
export const LINK_PATHS = {
  verifyEmail: '/verify-email',
  resetPassword: '/reset-password',
  setPassword: '/set-password',
  /** Signed-in customers: /account/orders/CAN-2612-00042. */
  accountOrders: '/account/orders',
  /** Guests: /track-order?number=…  (they confirm with their phone number). */
  trackOrder: '/track-order',
} as const;

/**
 * Every image upload is stored as WebP at three widths so phones never
 * download the large one: `url` (1600), `mediumUrl` (800), `thumbUrl` (400).
 */
export const IMAGES = {
  widths: { large: 1600, medium: 800, thumb: 400 },
  webpQuality: 80,
  allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
  maxFilesPerRequest: 8,
  maxPerProduct: 12,
} as const;

/** Used when the store settings row is missing (tests, fresh databases). */
export const DEFAULT_LOW_STOCK_THRESHOLD = 5;

export const CATALOG = {
  /** Top level, child, grandchild. The storefront menu shows two levels. */
  maxCategoryDepth: 3,
  /** Products per bulk action request. */
  maxBulkIds: 200,
  relatedLimit: 8,
  suggestLimit: 8,
  /** A product view from the same IP is counted once per window. */
  viewDebounceMs: 30 * 60_000,
} as const;

export const CART = {
  /** Guest carts expire after this long without a change (sliding). */
  guestTtlMs: 30 * 86_400_000,
  /** Per line: a shop limit, not stock (stock is checked separately). */
  maxQuantity: 99,
  maxLines: 50,
  /** Header the storefront sends with the guest cart token it was given. */
  tokenHeader: 'x-cart-token',
} as const;

export const WISHLIST = { maxItems: 200 } as const;

export const ADDRESSES = { maxPerCustomer: 10 } as const;

export const CHECKOUT = {
  /** Header with a client-generated key; a retried "Place order" returns the same order. */
  idempotencyHeader: 'idempotency-key',
  idempotencyKeyPattern: /^[A-Za-z0-9_-]{16,100}$/,
} as const;
