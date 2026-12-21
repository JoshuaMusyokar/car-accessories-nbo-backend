import { execSync } from 'node:child_process';
import { applyTestEnv } from './env.ts';

/** Applies migrations to the test database once per run. */
export default function setup() {
  applyTestEnv();
  execSync('npx prisma migrate deploy', { stdio: 'pipe', env: process.env });
}
