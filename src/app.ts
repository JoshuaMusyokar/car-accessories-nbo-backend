import { randomUUID } from 'node:crypto';
import cors from 'cors';
import express, { type Express, type RequestHandler } from 'express';
import helmet from 'helmet';
import hpp from 'hpp';
import { pinoHttp } from 'pino-http';
import { API_PREFIX, BODY_LIMIT } from './config/constants.ts';
import { env, isProduction, isTest, urls } from './config/env.ts';
import { logger } from './lib/logger.ts';
import { getOpenApiDocument, swaggerHtml, swaggerInitJs } from './lib/openapi.ts';
import { pingDatabase } from './lib/prisma.ts';
import { UPLOADS_ROUTE, uploadRoot } from './lib/storage.ts';
import { errorHandler } from './middleware/error-handler.ts';
import { notFoundHandler } from './middleware/not-found.ts';
import { clientIp } from './middleware/client-ip.ts';
import { createLimiters } from './middleware/rate-limit.ts';
import { verifyDocsCredentials } from './modules/auth/auth.service.ts';
import { apiRoutes } from './routes/index.ts';

export interface AppOptions {
  /** Defaults to on, except under NODE_ENV=test. */
  rateLimits?: boolean;
  /** Require an admin login for /api/docs. Defaults to on in production. */
  protectDocs?: boolean;
}

/** Builds the Express app without listening, so tests can drive it with Supertest. */
export function createApp(options: AppOptions = {}): Express {
  const app = express();
  const limiters = createLimiters(options.rateLimits ?? !isTest, env.INTERNAL_API_KEY);

  app.disable('x-powered-by');
  app.set('trust proxy', 1); // exactly one reverse proxy (Caddy or Nginx) in front
  app.set('query parser', 'extended');
  // Before logging and rate limits: relayed sign-ins carry the shopper's IP (see client-ip.ts).
  app.use(clientIp(env.INTERNAL_API_KEY));

  app.use(
    pinoHttp({
      logger,
      genReqId: (req, res) => {
        const incoming = req.headers['x-request-id'];
        const id =
          typeof incoming === 'string' && /^[\w-]{1,100}$/.test(incoming) ? incoming : randomUUID();
        res.setHeader('x-request-id', id);
        return id;
      },
      customLogLevel: (_req, res, err) =>
        err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
      // Method, path, status and duration only: never bodies, tokens or cookies.
      serializers: {
        req: (req: { id: string; method: string; url: string }) => ({
          id: req.id,
          method: req.method,
          url: req.url,
        }),
        res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
      },
      autoLogging: { ignore: (req) => req.url === '/health' },
    }),
  );

  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  const allowedOrigins = new Set([urls.storefront, urls.admin]);
  app.use(
    cors({
      // Requests without an Origin (server-side rendering, curl, mobile webviews) are allowed;
      // browsers on other sites are not.
      origin: (origin, cb) => cb(null, !origin || allowedOrigins.has(origin)),
      credentials: true,
      exposedHeaders: ['x-request-id', 'Content-Disposition', 'RateLimit', 'RateLimit-Policy'],
      maxAge: 600,
    }),
  );
  app.use(express.json({ limit: BODY_LIMIT }));
  app.use(express.urlencoded({ extended: false, limit: BODY_LIMIT }));
  app.use(hpp());

  // Liveness + database check for Docker, CI and uptime monitors.
  app.get('/health', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      await pingDatabase();
      res.json({
        success: true,
        data: { status: 'ok', db: 'ok', uptime: Math.round(process.uptime()) },
      });
    } catch (err) {
      logger.error({ err }, 'Health check failed');
      res.status(503).json({
        success: false,
        error: { code: 'INTERNAL_ERROR', message: 'Database unavailable' },
      });
    }
  });

  // API docs: open in development; in production behind an Admin/Super Admin login.
  // Every docs route counts towards the sign-in limit, since each one checks a password.
  const docsGuard = createDocsGuard(options.protectDocs ?? isProduction);
  app.get('/api/docs', limiters.loginIp, docsGuard, (_req, res) => {
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self' https://unpkg.com; style-src 'self' 'unsafe-inline' https://unpkg.com; img-src 'self' data: https:; connect-src 'self'",
    );
    res.type('html').send(swaggerHtml);
  });
  app.get('/api/docs/swagger-init.js', limiters.loginIp, docsGuard, (_req, res) =>
    res.type('application/javascript').send(swaggerInitJs),
  );
  app.get('/api/docs/openapi.json', limiters.loginIp, docsGuard, (_req, res) =>
    res.json(getOpenApiDocument()),
  );

  // Uploaded images. File names are random and never reused, so they can be cached for a year.
  app.use(
    UPLOADS_ROUTE,
    express.static(uploadRoot, {
      index: false,
      dotfiles: 'deny',
      redirect: false,
      immutable: true,
      maxAge: '365d',
    }),
  );

  app.use(API_PREFIX, apiRoutes(limiters));

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

/**
 * HTTP Basic auth with a Super Admin or Admin email and password. The browser
 * shows its own sign-in prompt, so the docs need no login page.
 */
export function createDocsGuard(enabled: boolean): RequestHandler {
  if (!enabled) return (_req, _res, next) => next();
  return async (req, res, next) => {
    const header = req.headers.authorization ?? '';
    if (header.startsWith('Basic ')) {
      const decoded = Buffer.from(header.slice(6), 'base64').toString('utf8');
      const idx = decoded.indexOf(':');
      if (idx > 0 && (await verifyDocsCredentials(decoded.slice(0, idx), decoded.slice(idx + 1)))) {
        return next();
      }
    }
    res.setHeader('WWW-Authenticate', 'Basic realm="API docs", charset="UTF-8"');
    res.status(401).json({
      success: false,
      error: { code: 'UNAUTHORIZED', message: 'Admin sign-in required' },
    });
  };
}
