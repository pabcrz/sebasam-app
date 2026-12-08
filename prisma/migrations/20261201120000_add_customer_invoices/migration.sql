-- CreateEnum
CREATE TYPE "InvoicePaymentMethod" AS ENUM ('PUE', 'PPD');

-- AlterTable
ALTER TABLE "PayableNote" ADD COLUMN "requiresInvoice" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "CustomerInvoice" (
    "id" TEXT NOT NULL,
    "uuid" TEXT NOT NULL,
    "series" TEXT,
    "folio" TEXT,
    "issuedAt" TIMESTAMP(3) NOT NULL,
    "issuerRfc" TEXT NOT NULL,
    "receiverRfc" TEXT NOT NULL,
    "receiverName" TEXT,
    "subtotalCents" INTEGER NOT NULL,
    "totalCents" INTEGER NOT NULL,
    "withheldCents" INTEGER NOT NULL DEFAULT 0,
    "paymentMethod" "InvoicePaymentMethod" NOT NULL,
    "xmlPath" TEXT NOT NULL,
    "pdfPath" TEXT,
    "uploadedById" UUID,
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CustomerInvoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomerInvoiceNote" (
    "invoiceId" TEXT NOT NULL,
    "payableNoteId" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,

    CONSTRAINT "CustomerInvoiceNote_pkey" PRIMARY KEY ("invoiceId","payableNoteId")
);

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN "invoiceId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "CustomerInvoice_uuid_key" ON "CustomerInvoice"("uuid");

-- CreateIndex
CREATE INDEX "CustomerInvoice_issuedAt_idx" ON "CustomerInvoice"("issuedAt");

-- CreateIndex
CREATE INDEX "CustomerInvoiceNote_payableNoteId_idx" ON "CustomerInvoiceNote"("payableNoteId");

-- CreateIndex
CREATE INDEX "Payment_invoiceId_idx" ON "Payment"("invoiceId");

-- AddForeignKey
ALTER TABLE "CustomerInvoiceNote" ADD CONSTRAINT "CustomerInvoiceNote_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "CustomerInvoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerInvoiceNote" ADD CONSTRAINT "CustomerInvoiceNote_payableNoteId_fkey" FOREIGN KEY ("payableNoteId") REFERENCES "PayableNote"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "CustomerInvoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Row level security: only the server (service role / direct connection) reads or writes these tables.
ALTER TABLE "CustomerInvoice" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CustomerInvoiceNote" ENABLE ROW LEVEL SECURITY;
