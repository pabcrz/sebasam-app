-- AlterTable
ALTER TABLE "Expense" ADD COLUMN     "supplierInvoiceId" TEXT;

-- AlterTable
ALTER TABLE "ExpenseSupplier" ADD COLUMN     "rfc" TEXT;

-- CreateTable
CREATE TABLE "SupplierInvoice" (
    "id" TEXT NOT NULL,
    "uuid" TEXT NOT NULL,
    "series" TEXT,
    "folio" TEXT,
    "issuedAt" TIMESTAMP(3) NOT NULL,
    "supplierId" TEXT NOT NULL,
    "issuerRfc" TEXT NOT NULL,
    "issuerName" TEXT,
    "subtotalCents" INTEGER NOT NULL,
    "totalCents" INTEGER NOT NULL,
    "withheldCents" INTEGER NOT NULL DEFAULT 0,
    "paymentMethod" "InvoicePaymentMethod" NOT NULL,
    "dueDate" DATE,
    "xmlPath" TEXT NOT NULL,
    "pdfPath" TEXT,
    "uploadedById" UUID,
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SupplierInvoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupplierInvoiceLine" (
    "id" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "quantity" DECIMAL(18,6) NOT NULL,
    "unit" TEXT,
    "unitPrice" DECIMAL(18,6) NOT NULL,
    "totalCents" INTEGER NOT NULL,
    "discountCents" INTEGER NOT NULL DEFAULT 0,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "SupplierInvoiceLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SupplierInvoice_uuid_key" ON "SupplierInvoice"("uuid");

-- CreateIndex
CREATE INDEX "SupplierInvoice_supplierId_idx" ON "SupplierInvoice"("supplierId");

-- CreateIndex
CREATE INDEX "SupplierInvoice_issuedAt_idx" ON "SupplierInvoice"("issuedAt");

-- CreateIndex
CREATE INDEX "SupplierInvoiceLine_invoiceId_idx" ON "SupplierInvoiceLine"("invoiceId");

-- CreateIndex
CREATE INDEX "Expense_supplierInvoiceId_idx" ON "Expense"("supplierInvoiceId");

-- CreateIndex
CREATE UNIQUE INDEX "ExpenseSupplier_rfc_key" ON "ExpenseSupplier"("rfc");

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_supplierInvoiceId_fkey" FOREIGN KEY ("supplierInvoiceId") REFERENCES "SupplierInvoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierInvoice" ADD CONSTRAINT "SupplierInvoice_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "ExpenseSupplier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierInvoiceLine" ADD CONSTRAINT "SupplierInvoiceLine_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "SupplierInvoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Row level security: only the server (service role / direct connection) reads or writes these tables.
ALTER TABLE "SupplierInvoice" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SupplierInvoiceLine" ENABLE ROW LEVEL SECURITY;
