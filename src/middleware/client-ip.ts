import { isIP } from 'node:net';
import type { RequestHandler } from 'express';
import { isTrustedServer } from './rate-limit.ts';

export const CLIENT_IP_HEADER = 'x-client-ip';

/**
 * The storefront's sign-in relay calls the API from its own server, so without this every
 * shopper's sign-in would share the storefront's IP (one rate-limit bucket, wrong audit IP).
 * When a request carries the shared internal key, the shopper's address it reports in
 * `x-client-ip` becomes `req.ip`. Without the key the header is ignored, so nobody else can
 * pick their own rate-limit bucket. Only a single, valid IPv4/IPv6 address is accepted.
 */
export function clientIp(internalKey: string | undefined): RequestHandler {
  return (req, _res, next) => {
    const reported = req.get(CLIENT_IP_HEADER)?.trim();
    if (reported && isIP(reported) && isTrustedServer(req.get('x-internal-key'), internalKey)) {
      // req.ip is a getter on Express's request prototype; an own property shadows it.
      Object.defineProperty(req, 'ip', { value: reported, configurable: true, enumerable: true });
    }
    next();
  };
}
