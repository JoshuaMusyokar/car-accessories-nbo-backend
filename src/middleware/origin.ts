import type { RequestHandler } from 'express';
import { forbidden } from '../utils/api-error.ts';

/**
 * Cross-site request forgery guard for the endpoints that act on the refresh
 * cookie alone (refresh, logout). A browser always sends `Origin` on a POST;
 * if it names a site other than the app the cookie belongs to, the request is
 * refused. Requests without an Origin (server-side calls, curl) pass, because
 * no browser cookie is involved in a forged form post without one.
 *
 * SameSite=Lax already blocks this in the default setup; this keeps the
 * protection when COOKIE_SAMESITE=none (apps on another site than the API).
 */
export function trustedOrigin(...allowed: string[]): RequestHandler {
  const origins = new Set(allowed);
  return (req, _res, next) => {
    const origin = req.headers.origin;
    if (origin && !origins.has(origin)) {
      return next(forbidden('This request did not come from the store website.'));
    }
    next();
  };
}
