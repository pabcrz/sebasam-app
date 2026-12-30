import { INVOICE_TOLERANCE_CENTS, type InvoiceCoverage, type InvoiceStatus } from "@/features/invoices/status";

/** What a supplier invoice has covered: the sum of the active expenses linked to it. Never stored. */
export function supplierInvoiceCoverage(totalCents: number, paidCents: number): InvoiceCoverage {
  const settled = paidCents > 0 && totalCents - paidCents <= INVOICE_TOLERANCE_CENTS;
  const status: InvoiceStatus = settled ? "PAID" : paidCents > 0 ? "PARTIAL" : "PENDING";
  return { coveredCents: paidCents, pendingCents: settled ? 0 : totalCents - paidCents, status };
}

/** Overdue once the due date is before today and the invoice is not paid. */
export function isSupplierInvoiceOverdue(input: { dueDate: Date | null; status: InvoiceStatus; today: Date }) {
  return input.dueDate !== null && input.status !== "PAID" && input.dueDate.getTime() < input.today.getTime();
}
