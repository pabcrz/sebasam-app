import { PayableNoteStatus, PaymentStatus } from "@/generated/prisma/client";
import { getEffectiveSettlementTotals } from "@/features/settlement-agreements/domain";
import { requireOperationalRole } from "@/lib/auth/session";
import { prisma } from "@/lib/prisma";
import {
  allocateNotePayments,
  invoiceLabel,
  summarizeNoteInvoicing,
  type ApplicationForStatus,
  type InvoiceCoverage,
  type InvoiceForStatus,
  type InvoiceStatus,
} from "./status";

export type NoteInvoice = InvoiceForStatus &
  InvoiceCoverage & { uuid: string; totalCents: number; paymentMethod: "PUE" | "PPD"; hasPdf: boolean };

export type NoteInvoicing = {
  payableNoteId: string;
  noteTotalCents: number;
  hasTax: boolean;
  requiresInvoice: boolean;
  invoicedCents: number;
  toInvoice: boolean;
  warnings: string[];
  invoices: NoteInvoice[];
};

function group<T extends { payableNoteId: string }>(rows: T[]) {
  const byNote = new Map<string, T[]>();
  for (const row of rows) byNote.set(row.payableNoteId, [...(byNote.get(row.payableNoteId) ?? []), row]);
  return byNote;
}

/** Invoices of each note with their derived payment status, in three queries however many notes there are. */
export async function getNoteInvoicing(payableNoteIds: string[]): Promise<Map<string, NoteInvoicing>> {
  const result = new Map<string, NoteInvoicing>();
  if (payableNoteIds.length === 0) return result;
  await requireOperationalRole();

  const [notes, links, applications] = await Promise.all([
    prisma.payableNote.findMany({
      where: { id: { in: payableNoteIds } },
      select: {
        id: true,
        totalCents: true,
        taxCents: true,
        requiresInvoice: true,
        workOrderId: true,
        quote: {
          select: {
            subtotalCents: true,
            discountCents: true,
            taxCents: true,
            totalCents: true,
            taxEnabled: true,
            items: { select: { quantity: true, unitPriceCents: true } },
            settlementAgreement: {
              select: { id: true, status: true, settlementBaseCents: true, settlementTaxCents: true, settlementTotalCents: true },
            },
          },
        },
      },
    }),
    prisma.customerInvoiceNote.findMany({
      where: { payableNoteId: { in: payableNoteIds } },
      select: {
        payableNoteId: true,
        amountCents: true,
        invoice: {
          select: {
            id: true,
            uuid: true,
            series: true,
            folio: true,
            issuedAt: true,
            totalCents: true,
            withheldCents: true,
            paymentMethod: true,
            pdfPath: true,
            cancelledAt: true,
          },
        },
      },
    }),
    prisma.paymentApplication.findMany({
      where: {
        payableNoteId: { in: payableNoteIds },
        reversedAt: null,
        payment: { status: PaymentStatus.PAID, reversedAt: null },
      },
      select: { payableNoteId: true, amountCents: true, payment: { select: { invoiceId: true } } },
    }),
  ]);

  const linksByNote = group(links);
  const applicationsByNote = group(applications);

  for (const note of notes) {
    const noteTotalCents =
      note.quote && note.workOrderId
        ? getEffectiveSettlementTotals(note.quote, note.quote.settlementAgreement).totalCents
        : note.totalCents;
    const hasTax = Number(note.quote?.taxCents ?? note.taxCents ?? 0) > 0;

    const rows = (linksByNote.get(note.id) ?? []).filter(({ invoice }) => !invoice.cancelledAt);
    const forStatus: InvoiceForStatus[] = rows.map(({ amountCents, invoice }) => ({
      id: invoice.id,
      issuedAt: invoice.issuedAt,
      series: invoice.series,
      folio: invoice.folio,
      linkCents: amountCents,
      withheldCents: invoice.withheldCents,
      cancelledAt: invoice.cancelledAt,
    }));
    const noteApplications: ApplicationForStatus[] = (applicationsByNote.get(note.id) ?? []).map((application) => ({
      amountCents: application.amountCents,
      invoiceId: application.payment.invoiceId,
    }));
    const coverage = allocateNotePayments(forStatus, noteApplications);

    const invoices: NoteInvoice[] = rows
      .map(({ invoice }, index) => ({
        ...forStatus[index],
        ...coverage.get(invoice.id)!,
        uuid: invoice.uuid,
        totalCents: invoice.totalCents,
        paymentMethod: invoice.paymentMethod,
        hasPdf: invoice.pdfPath !== null,
      }))
      .sort((a, b) => a.issuedAt.getTime() - b.issuedAt.getTime() || a.id.localeCompare(b.id));

    const summary = summarizeNoteInvoicing({
      noteTotalCents,
      hasTax,
      requiresInvoice: note.requiresInvoice,
      invoices: forStatus,
    });
    result.set(note.id, {
      payableNoteId: note.id,
      noteTotalCents,
      hasTax,
      requiresInvoice: note.requiresInvoice,
      invoicedCents: summary.invoicedCents,
      toInvoice: summary.toInvoice,
      warnings: summary.warnings,
      invoices,
    });
  }
  return result;
}

export type InvoiceListStatus = "all" | "to-invoice" | "pending" | "partial" | "paid";

export type InvoiceListRow = {
  payableNoteId: string;
  noteReference: string;
  /** Month (YYYY-MM, Mexico City) the note belongs to, to open it in the notes page. */
  noteMonth: string;
  customerName: string;
  invoiceId: string | null;
  folio: string | null;
  totalCents: number;
  pendingCents: number;
  status: InvoiceStatus | "TO_INVOICE";
};

const PAGE_SIZE = 20;
const ORDER = { TO_INVOICE: 0, PENDING: 1, PARTIAL: 2, PAID: 3 } as const;
const FILTER_STATUS = { "to-invoice": "TO_INVOICE", pending: "PENDING", partial: "PARTIAL", paid: "PAID" } as const;

function mexicoCityMonth(date: Date | null | undefined) {
  return date ? date.toLocaleDateString("en-CA", { timeZone: "America/Mexico_City" }).slice(0, 7) : "";
}

/**
 * Invoices (and notes still to invoice) with their derived status.
 * shortcut: status is derived, so it filters in memory over the notes that have invoices or require one; revisit past ~500 such notes.
 */
export async function listInvoicing(input: { status: InvoiceListStatus; search?: string; page: number }) {
  await requireOperationalRole();

  const notes = await prisma.payableNote.findMany({
    where: {
      status: PayableNoteStatus.ISSUED,
      OR: [{ requiresInvoice: true }, { invoiceLinks: { some: { invoice: { cancelledAt: null } } } }],
    },
    select: {
      id: true,
      referenceNumber: true,
      issuedAt: true,
      customer: { select: { name: true, commercialName: true } },
      workOrder: { select: { completedAt: true } },
    },
  });
  const invoicing = await getNoteInvoicing(notes.map((note) => note.id));

  const sortable: Array<InvoiceListRow & { sortDate: number }> = [];
  for (const note of notes) {
    const summary = invoicing.get(note.id);
    if (!summary) continue;
    const base = {
      payableNoteId: note.id,
      noteReference: note.referenceNumber,
      noteMonth: mexicoCityMonth(note.workOrder?.completedAt ?? note.issuedAt),
      customerName: note.customer?.commercialName || note.customer?.name || "Sin cliente",
    };
    if (summary.toInvoice) {
      sortable.push({
        ...base,
        invoiceId: null,
        folio: null,
        totalCents: summary.noteTotalCents,
        pendingCents: Math.max(0, summary.noteTotalCents - summary.invoicedCents),
        status: "TO_INVOICE",
        sortDate: 0,
      });
    }
    for (const invoice of summary.invoices) {
      sortable.push({
        ...base,
        invoiceId: invoice.id,
        folio: invoiceLabel(invoice),
        totalCents: invoice.totalCents,
        pendingCents: invoice.pendingCents,
        status: invoice.status,
        sortDate: invoice.issuedAt.getTime(),
      });
    }
  }

  const wanted = input.status === "all" ? null : FILTER_STATUS[input.status];
  const search = input.search?.trim().toLowerCase();
  const filtered = sortable
    .filter((row) => !wanted || row.status === wanted)
    .filter((row) => !search || [row.customerName, row.noteReference, row.folio ?? ""].some((text) => text.toLowerCase().includes(search)))
    .sort((a, b) => ORDER[a.status] - ORDER[b.status] || a.sortDate - b.sortDate || a.noteReference.localeCompare(b.noteReference));

  const page = Math.max(1, input.page);
  return {
    rows: filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map(({ sortDate, ...row }) => (void sortDate, row)),
    hasNextPage: filtered.length > page * PAGE_SIZE,
    page,
    pendingCents: filtered.reduce((total, row) => total + (row.invoiceId && row.status !== "PAID" ? row.pendingCents : 0), 0),
  };
}
