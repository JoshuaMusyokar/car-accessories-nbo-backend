import os from 'node:os';
import path from 'node:path';

/** Points the app at the test database with safe defaults. Used by global and per-file setup. */
export function applyTestEnv(): void {
  try {
    process.loadEnvFile();
  } catch {
    // CI provides the variables directly.
  }
  const testUrl = process.env.DATABASE_URL_TEST;
  if (!testUrl) throw new Error('DATABASE_URL_TEST must be set to run tests');
  if (process.env.CAN_TEST_ENV !== '1' && process.env.DATABASE_URL === testUrl && !process.env.CI) {
    // The suite truncates every table: refuse to run against the development database.
    throw new Error('DATABASE_URL_TEST must differ from DATABASE_URL');
  }
  Object.assign(process.env, {
    CAN_TEST_ENV: '1',
    NODE_ENV: 'test',
    DATABASE_URL: testUrl,
    STOREFRONT_URL: 'http://localhost:3000',
    ADMIN_URL: 'http://localhost:5173',
    PUBLIC_API_URL: 'http://localhost:4000',
    INTERNAL_API_KEY: 'test-internal-key-0123456789abcdefghijklmnop',
    JWT_ACCESS_SECRET: 'test-access-secret-0123456789abcdefghijklmnop',
    SMTP_HOST: '',
    LOG_LEVEL: 'silent',
    UPLOAD_DIR: path.join(os.tmpdir(), 'can-test-uploads'),
  });
}
