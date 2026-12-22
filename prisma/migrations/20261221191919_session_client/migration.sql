-- CreateEnum
CREATE TYPE "SessionClient" AS ENUM ('STOREFRONT', 'ADMIN');

-- AlterTable
ALTER TABLE "Session" ADD COLUMN     "client" "SessionClient" NOT NULL DEFAULT 'STOREFRONT';
