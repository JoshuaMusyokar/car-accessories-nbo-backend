import { z } from 'zod';

try {
  process.loadEnvFile();
} catch {
  // No .env file: rely on the real environment (Docker, CI).
}

/** Empty strings in .env files ("SMTP_HOST=") mean "not set". */
const blankToUndefined = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  STOREFRONT_URL: z.url(),
  ADMIN_URL: z.url(),
  PUBLIC_API_URL: z.url(),
  LOG_LEVEL: z.preprocess(
    blankToUndefined,
    z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).optional(),
  ),
  /** Signs the 15-minute access tokens. At least 32 random characters. */
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  JWT_ACCESS_TTL: z.string().default('15m'),
  /** How long a customer stays signed in without activity (sliding). Long, for phones. */
  CUSTOMER_SESSION_TTL: z.string().default('30d'),
  /** How long a staff member stays signed in to the admin without activity (sliding). */
  STAFF_SESSION_TTL: z.string().default('7d'),
  /**
   * `lax` when the storefront/admin and the API share a site (shop.example.com +
   * api.example.com). `none` only when they are on different sites (requires HTTPS).
   */
  COOKIE_SAMESITE: z.enum(['lax', 'strict', 'none']).default('lax'),
  /** Leave SMTP_HOST empty in development: emails are logged instead of sent. */
  SMTP_HOST: z.preprocess(blankToUndefined, z.string().optional()),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_USER: z.preprocess(blankToUndefined, z.string().optional()),
  SMTP_PASS: z.preprocess(blankToUndefined, z.string().optional()),
  MAIL_FROM: z.string().default('Car Accessories NBO <no-reply@caraccessoriesnbo.co.ke>'),
  /** Where uploaded images are written (a Docker volume in production). */
  UPLOAD_DIR: z.string().default('./uploads'),
  /** Per-file upload limit in megabytes. */
  MAX_UPLOAD_MB: z.coerce.number().positive().max(20).default(5),
  /**
   * Shared secret the storefront's server sends as `x-internal-key` so its
   * page rendering (a few shared hosting IPs) is not caught by the per-IP
   * rate limit. Leave empty to disable.
   */
  INTERNAL_API_KEY: z.preprocess(
    blankToUndefined,
    z.string().min(32, 'INTERNAL_API_KEY must be at least 32 characters').optional(),
  ),
});

export type Env = z.infer<typeof envSchema>;

function loadEnv(): Env {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
    // The logger depends on env, so write to stderr directly and fail fast.
    process.stderr.write(`Invalid environment configuration:\n${lines.join('\n')}\n`);
    process.exit(1);
  }
  return parsed.data;
}

export const env = loadEnv();

export const isProduction = env.NODE_ENV === 'production';
export const isTest = env.NODE_ENV === 'test';

/**
 * Production must be served over HTTPS: the refresh cookies are Secure, and
 * CORS compares exact origins. Catches an http:// URL copied from development.
 */
if (isProduction) {
  const insecure = (['STOREFRONT_URL', 'ADMIN_URL', 'PUBLIC_API_URL'] as const).filter(
    (k) => !env[k].startsWith('https://'),
  );
  if (insecure.length) {
    process.stderr.write(`In production these must be https:// URLs: ${insecure.join(', ')}\n`);
    process.exit(1);
  }
}

if (env.COOKIE_SAMESITE === 'none' && !isProduction && !isTest) {
  process.stderr.write('COOKIE_SAMESITE=none only works over HTTPS (production).\n');
}

/** Base URLs without a trailing slash. */
export const urls = {
  storefront: env.STOREFRONT_URL.replace(/\/+$/, ''),
  admin: env.ADMIN_URL.replace(/\/+$/, ''),
  api: env.PUBLIC_API_URL.replace(/\/+$/, ''),
};
