-- AlterTable
ALTER TABLE "Renewal" ADD COLUMN     "customerId" TEXT,
ADD COLUMN     "direction" TEXT NOT NULL DEFAULT 'PAY',
ADD COLUMN     "itemId" TEXT,
ADD COLUMN     "sourceInvoiceId" TEXT;

-- AlterTable
ALTER TABLE "RenewalEvent" ADD COLUMN     "invoiceId" TEXT,
ADD COLUMN     "prevRenewalDate" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "Renewal_direction_customerId_itemId_idx" ON "Renewal"("direction", "customerId", "itemId");

-- AddForeignKey
ALTER TABLE "Renewal" ADD CONSTRAINT "Renewal_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Party"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Renewal" ADD CONSTRAINT "Renewal_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "Item"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Renewal" ADD CONSTRAINT "Renewal_sourceInvoiceId_fkey" FOREIGN KEY ("sourceInvoiceId") REFERENCES "Invoice"("id") ON DELETE SET NULL ON UPDATE CASCADE;

