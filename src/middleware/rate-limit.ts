import { timingSafeEqual } from 'node:crypto';
import type { Request, RequestHandler } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { RATE_LIMITS } from '../config/constants.ts';

export type LimiterName = keyof typeof RATE_LIMITS;
export type Limiters = Record<LimiterName, RequestHandler>;

const passthrough: RequestHandler = (_req, _res, next) => next();

/** True when the request carries the storefront server's shared key (constant-time compare). */
export function isTrustedServer(header: string | undefined, key: string | undefined): boolean {
  if (!key || !header) return false;
  const a = Buffer.from(header);
  const b = Buffer.from(key);
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface LimiterOptions {
  windowMs: number;
  limit: number;
  message: string;
  skip?: (req: Request) => boolean;
  /** Extra key part (e.g. the email being tried); combined with the client IP. */
  keyPart?: (req: Request) => string | undefined;
}

/** IPv6 addresses are grouped by /56 so one machine cannot rotate through addresses. */
const ipKey = (req: Request) => ipKeyGenerator(req.ip ?? 'unknown');

/** A limiter that answers in the API's error envelope. Keyed by IP (plus `keyPart`). */
export function buildLimiter({
  windowMs,
  limit,
  message,
  skip,
  keyPart,
}: LimiterOptions): RequestHandler {
  return rateLimit({
    windowMs,
    limit,
    skip,
    keyGenerator: keyPart
      ? (req) => `${ipKey(req)}|${(keyPart(req) ?? '').toLowerCase().slice(0, 200)}`
      : ipKey,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json({ success: false, error: { code: 'RATE_LIMITED', message } });
    },
  });
}

const bodyField = (field: string) => (req: Request) => {
  const value = (req.body as Record<string, unknown> | undefined)?.[field];
  return typeof value === 'string' ? value.trim() : undefined;
};

/** Created per app instance so each test app gets its own in-memory counters. */
export function createLimiters(enabled: boolean, internalKey?: string): Limiters {
  if (!enabled) {
    return Object.fromEntries(
      Object.keys(RATE_LIMITS).map((name) => [name, passthrough]),
    ) as Limiters;
  }
  return {
    global: buildLimiter({
      ...RATE_LIMITS.global,
      message: 'Too many requests, please slow down',
      skip: (req) => isTrustedServer(req.get('x-internal-key'), internalKey),
    }),
    login: buildLimiter({
      ...RATE_LIMITS.login,
      message: 'Too many sign-in attempts. Try again in 15 minutes, or reset your password.',
      keyPart: bodyField('identifier'),
    }),
    loginIp: buildLimiter({
      ...RATE_LIMITS.loginIp,
      message: 'Too many sign-in attempts from this network. Try again in 15 minutes.',
    }),
    register: buildLimiter({
      ...RATE_LIMITS.register,
      message: 'Too many accounts created from this network. Try again later.',
    }),
    accountEmail: buildLimiter({
      ...RATE_LIMITS.accountEmail,
      message: 'Too many emails requested. Try again in 15 minutes.',
      keyPart: bodyField('email'),
    }),
    coupon: buildLimiter({
      ...RATE_LIMITS.coupon,
      message: 'Too many coupon attempts. Try again in 15 minutes.',
    }),
    checkout: buildLimiter({
      ...RATE_LIMITS.checkout,
      message: 'Too many orders from this network. Try again in a few minutes.',
    }),
    orderTrack: buildLimiter({
      ...RATE_LIMITS.orderTrack,
      message: 'Too many order lookups. Try again in 15 minutes.',
    }),
    reviews: buildLimiter({
      ...RATE_LIMITS.reviews,
      message: 'Too many reviews from this network. Try again later.',
    }),
  };
}
