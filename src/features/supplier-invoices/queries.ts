import type { ExpenseCategory } from "@/generated/prisma/client";
import { invoiceLabel, type InvoiceStatus } from "@/features/invoices/status";
import { requireExpenseRole } from "@/lib/auth/session";
import { prisma } from "@/lib/prisma";
import { isSupplierInvoiceOverdue, supplierInvoiceCoverage } from "./status";

export type SupplierInvoiceListStatus = "all" | "pending" | "partial" | "paid" | "overdue";

export type SupplierInvoiceRow = {
  id: string;
  supplierId: string;
  supplierName: string;
  /** Usual expense category of the supplier; null until one is chosen. */
  supplierCategory: ExpenseCategory | null;
  label: string;
  issuedAt: Date;
  dueDate: Date | null;
  totalCents: number;
  paidCents: number;
  pendingCents: number;
  status: InvoiceStatus;
  overdue: boolean;
  hasPdf: boolean;
};

export type SupplierBalance = { supplierId: string; supplierName: string; pendingCents: number; invoices: number };

const PAGE_SIZE = 20;
const FILTER_STATUS = { pending: "PENDING", partial: "PARTIAL", paid: "PAID" } as const;
const NO_DUE_DATE = Number.MAX_SAFE_INTEGER;

/** Unpaid first, the soonest due on top; paid ones after, newest first. */
function byUrgency(a: SupplierInvoiceRow, b: SupplierInvoiceRow) {
  const paid = Number(a.status === "PAID") - Number(b.status === "PAID");
  if (paid !== 0) return paid;
  if (a.status === "PAID") return b.issuedAt.getTime() - a.issuedAt.getTime();
  return (a.dueDate?.getTime() ?? NO_DUE_DATE) - (b.dueDate?.getTime() ?? NO_DUE_DATE) || a.issuedAt.getTime() - b.issuedAt.getTime();
}

/**
 * Supplier invoices with their derived status and what is owed to each supplier.
 * shortcut: status is derived, so it filters in memory over the active invoices; revisit past ~500 of them.
 */
export async function listSupplierInvoices(input: { status: SupplierInvoiceListStatus; search?: string; page: number }) {
  await requireExpenseRole();

  const invoices = await prisma.supplierInvoice.findMany({
    where: { cancelledAt: null },
    select: {
      id: true,
      uuid: true,
      series: true,
      folio: true,
      issuedAt: true,
      dueDate: true,
      totalCents: true,
      pdfPath: true,
      supplierId: true,
      supplier: { select: { name: true, category: true } },
    },
  });
  const sums = invoices.length
    ? await prisma.expense.groupBy({
        by: ["supplierInvoiceId"],
        where: { deletedAt: null, supplierInvoiceId: { in: invoices.map((invoice) => invoice.id) } },
        _sum: { amountCents: true },
      })
    : [];
  const paidByInvoice = new Map(sums.map((sum) => [sum.supplierInvoiceId, sum._sum.amountCents ?? 0]));
  const today = new Date(`${new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date())}T00:00:00.000Z`);
  const search = input.search?.trim().toLowerCase();

  const filtered = invoices
    .map((invoice) => {
      const { coveredCents, pendingCents, status } = supplierInvoiceCoverage(invoice.totalCents, paidByInvoice.get(invoice.id) ?? 0);
      return {
        uuid: invoice.uuid,
        row: {
          id: invoice.id,
          supplierId: invoice.supplierId,
          supplierName: invoice.supplier.name,
          supplierCategory: invoice.supplier.category,
          label: invoiceLabel(invoice),
          issuedAt: invoice.issuedAt,
          dueDate: invoice.dueDate,
          totalCents: invoice.totalCents,
          paidCents: coveredCents,
          pendingCents,
          status,
          overdue: isSupplierInvoiceOverdue({ dueDate: invoice.dueDate, status, today }),
          hasPdf: invoice.pdfPath !== null,
        } satisfies SupplierInvoiceRow,
      };
    })
    .filter(({ row }) => input.status === "all" || (input.status === "overdue" ? row.overdue : row.status === FILTER_STATUS[input.status]))
    .filter(
      ({ row, uuid }) =>
        !search ||
        row.supplierName.toLowerCase().includes(search) ||
        row.label.toLowerCase().includes(search) ||
        uuid.toLowerCase().startsWith(search),
    )
    .map(({ row }) => row)
    .sort(byUrgency);

  const balances = new Map<string, SupplierBalance>();
  for (const row of filtered) {
    if (row.pendingCents <= 0) continue;
    const balance = balances.get(row.supplierId) ?? { supplierId: row.supplierId, supplierName: row.supplierName, pendingCents: 0, invoices: 0 };
    balance.pendingCents += row.pendingCents;
    balance.invoices += 1;
    balances.set(row.supplierId, balance);
  }
  const bySupplier = [...balances.values()].sort((a, b) => b.pendingCents - a.pendingCents);

  const page = Math.max(1, input.page);
  return {
    rows: filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    hasNextPage: filtered.length > page * PAGE_SIZE,
    page,
    pendingCents: bySupplier.reduce((total, balance) => total + balance.pendingCents, 0),
    bySupplier,
  };
}
