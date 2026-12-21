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

/** Base URLs without a trailing slash. */
export const urls = {
  storefront: env.STOREFRONT_URL.replace(/\/+$/, ''),
  admin: env.ADMIN_URL.replace(/\/+$/, ''),
  api: env.PUBLIC_API_URL.replace(/\/+$/, ''),
};
