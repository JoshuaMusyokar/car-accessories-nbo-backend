import { execSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { applyTestEnv } from './env.ts';

/** Applies migrations to the test database once per run and empties the test upload folder. */
export default function setup() {
  applyTestEnv();
  execSync('npx prisma migrate deploy', { stdio: 'pipe', env: process.env });
  if (process.env.UPLOAD_DIR) rmSync(process.env.UPLOAD_DIR, { recursive: true, force: true });
}
