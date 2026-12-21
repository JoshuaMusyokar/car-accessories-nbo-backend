import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from '../generated/prisma/client.ts';
import { env } from '../config/env.ts';

/** The one PrismaClient for the process. */
export const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: env.DATABASE_URL }),
});

export type Tx = Prisma.TransactionClient;
/** Either the client or a transaction, so services can run inside a caller's transaction. */
export type Db = typeof prisma | Tx;

export async function pingDatabase(): Promise<void> {
  await prisma.$queryRaw`SELECT 1`;
}
