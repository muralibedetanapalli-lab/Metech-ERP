-- AlterTable
ALTER TABLE "CompanySettings" ADD COLUMN     "billOfSupplyPrefix" TEXT NOT NULL DEFAULT 'BOS';

-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "nonGst" BOOLEAN NOT NULL DEFAULT false;

