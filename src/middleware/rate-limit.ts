import { timingSafeEqual } from 'node:crypto';
import type { Request, RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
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
}

/** A per-IP limiter that answers in the API's error envelope. */
export function buildLimiter({ windowMs, limit, message, skip }: LimiterOptions): RequestHandler {
  return rateLimit({
    windowMs,
    limit,
    skip,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json({ success: false, error: { code: 'RATE_LIMITED', message } });
    },
  });
}

/** Created per app instance so each test app gets its own in-memory counters. */
export function createLimiters(enabled: boolean, internalKey?: string): Limiters {
  if (!enabled) return { global: passthrough };
  return {
    global: buildLimiter({
      ...RATE_LIMITS.global,
      message: 'Too many requests, please slow down',
      skip: (req) => isTrustedServer(req.get('x-internal-key'), internalKey),
    }),
  };
}
