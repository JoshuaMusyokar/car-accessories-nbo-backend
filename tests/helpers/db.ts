import { testOutbox } from '../../src/lib/mailer.ts';
import { prisma } from '../../src/lib/prisma.ts';

/** Empties every table (keeps the migration history) and the test email outbox. */
export async function resetDb(): Promise<void> {
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  if (tables.length) {
    const list = tables.map((t) => `"public"."${t.tablename}"`).join(', ');
    await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
  }
  testOutbox.length = 0;
}
