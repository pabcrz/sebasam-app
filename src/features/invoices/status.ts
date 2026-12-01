import { formatCents } from "@/features/quotes/lib/format";

/** Differences up to one peso count as covered: CFDI rounding rarely matches the note to the cent. */
export const INVOICE_TOLERANCE_CENTS = 100;

export type InvoiceStatus = "PENDING" | "PARTIAL" | "PAID";

/** What people call an invoice: series and folio, or the start of its UUID when it has neither. */
export function invoiceLabel(invoice: { series: string | null; folio: string | null; uuid: string }) {
  return [invoice.series, invoice.folio].filter(Boolean).join("-") || invoice.uuid.slice(0, 8);
}

export type InvoiceForStatus = {
  id: string;
  issuedAt: Date;
  series: string | null;
  folio: string | null;
  linkCents: number;
  withheldCents: number;
  cancelledAt: Date | null;
};

export type ApplicationForStatus = { amountCents: number; invoiceId: string | null };

export type InvoiceCoverage = { coveredCents: number; pendingCents: number; status: InvoiceStatus };

function activeInvoicesOldestFirst(invoices: InvoiceForStatus[]) {
  return invoices
    .filter((invoice) => !invoice.cancelledAt)
    .sort(
      (a, b) =>
        a.issuedAt.getTime() - b.issuedAt.getTime() ||
        (a.series ?? "").localeCompare(b.series ?? "") ||
        (a.folio ?? "").localeCompare(b.folio ?? "", undefined, { numeric: true }) ||
        a.id.localeCompare(b.id),
    );
}

/**
 * Derives what each invoice of one note has collected. `applications` must be the note's active ones.
 * Chosen payments fill their invoice first; the rest (and any excess) covers the oldest invoice first.
 */
export function allocateNotePayments(
  invoices: InvoiceForStatus[],
  applications: ApplicationForStatus[],
): Map<string, InvoiceCoverage> {
  const active = activeInvoicesOldestFirst(invoices);
  const covered = new Map(active.map((invoice) => [invoice.id, 0]));
  const capacity = new Map(active.map((invoice) => [invoice.id, invoice.linkCents]));

  let pool = 0;
  for (const { amountCents, invoiceId } of applications) {
    const room = invoiceId ? capacity.get(invoiceId) : undefined;
    if (invoiceId === null || room === undefined) {
      pool += amountCents;
      continue;
    }
    const applied = Math.min(amountCents, room - (covered.get(invoiceId) ?? 0));
    covered.set(invoiceId, (covered.get(invoiceId) ?? 0) + applied);
    pool += amountCents - applied;
  }

  for (const invoice of active) {
    if (pool <= 0) break;
    const applied = Math.min(pool, invoice.linkCents - (covered.get(invoice.id) ?? 0));
    covered.set(invoice.id, (covered.get(invoice.id) ?? 0) + applied);
    pool -= applied;
  }

  return new Map(
    active.map((invoice) => {
      const coveredCents = covered.get(invoice.id) ?? 0;
      const settled = coveredCents > 0 && invoice.linkCents - coveredCents <= INVOICE_TOLERANCE_CENTS;
      const status: InvoiceStatus = settled ? "PAID" : coveredCents > 0 ? "PARTIAL" : "PENDING";
      return [invoice.id, { coveredCents, pendingCents: settled ? 0 : invoice.linkCents - coveredCents, status }];
    }),
  );
}

export function summarizeNoteInvoicing(input: {
  noteTotalCents: number;
  hasTax: boolean;
  requiresInvoice: boolean;
  invoices: InvoiceForStatus[];
}) {
  const active = input.invoices.filter((invoice) => !invoice.cancelledAt);
  const withheldCents = active.reduce((total, invoice) => total + invoice.withheldCents, 0);
  const invoicedCents = active.reduce((total, invoice) => total + invoice.linkCents, 0) + withheldCents;

  const warnings: string[] = [];
  if (invoicedCents - input.noteTotalCents > INVOICE_TOLERANCE_CENTS) {
    warnings.push("Las facturas superan el total de la nota.");
  }
  if (active.length > 0 && !input.hasTax) {
    warnings.push("La nota tiene facturas pero ya no incluye IVA.");
  }
  if (withheldCents > 0) {
    warnings.push(`Esta nota quedará con ${formatCents(withheldCents)} pendientes por retención.`);
  }

  return {
    invoicedCents,
    withheldCents,
    toInvoice: input.requiresInvoice && input.noteTotalCents - invoicedCents > INVOICE_TOLERANCE_CENTS,
    warnings,
  };
}
