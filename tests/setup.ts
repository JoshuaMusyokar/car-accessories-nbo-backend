import { afterAll, beforeAll } from 'vitest';
import { applyTestEnv } from './env.ts';

applyTestEnv();

// Imported after the env is applied, so config/env.ts validates the test values.
const { resetDb } = await import('./helpers/db.ts');
const { prisma } = await import('../src/lib/prisma.ts');

beforeAll(async () => {
  await resetDb();
});

afterAll(async () => {
  await prisma.$disconnect();
});
