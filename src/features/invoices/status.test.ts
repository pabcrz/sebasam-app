import { describe, expect, it } from "vitest";
import {
  allocateNotePayments,
  summarizeNoteInvoicing,
  type InvoiceForStatus,
} from "./status";

function invoice(id: string, day: number, overrides: Partial<InvoiceForStatus> = {}): InvoiceForStatus {
  return {
    id,
    issuedAt: new Date(Date.UTC(2026, 10, day)),
    series: "A",
    folio: id.replace(/\D/g, ""),
    linkCents: 400000,
    withheldCents: 0,
    cancelledAt: null,
    ...overrides,
  };
}

const A1 = invoice("A1", 1);
const A2 = invoice("A2", 2);
const A3 = invoice("A3", 3);

function statuses(map: ReturnType<typeof allocateNotePayments>) {
  return ["A1", "A2", "A3"].map((id) => map.get(id)?.status);
}

describe("allocateNotePayments", () => {
  it("covers the oldest invoice first when no invoice is chosen", () => {
    const result = allocateNotePayments([A1, A2, A3], [{ amountCents: 400000, invoiceId: null }]);
    expect(statuses(result)).toEqual(["PAID", "PENDING", "PENDING"]);
  });

  it("covers the chosen invoice", () => {
    const result = allocateNotePayments([A1, A2, A3], [{ amountCents: 400000, invoiceId: "A2" }]);
    expect(statuses(result)).toEqual(["PENDING", "PAID", "PENDING"]);
  });

  it("moves the excess of a chosen invoice to the oldest", () => {
    const result = allocateNotePayments([A1, A2, A3], [{ amountCents: 600000, invoiceId: "A2" }]);
    expect(statuses(result)).toEqual(["PARTIAL", "PAID", "PENDING"]);
    expect(result.get("A1")).toMatchObject({ coveredCents: 200000, pendingCents: 200000 });
  });

  it("spreads an undesignated payment over the oldest invoices", () => {
    const result = allocateNotePayments([A1, A2, A3], [{ amountCents: 600000, invoiceId: null }]);
    expect(statuses(result)).toEqual(["PAID", "PARTIAL", "PENDING"]);
    expect(result.get("A2")?.coveredCents).toBe(200000);
  });

  it("applies chosen payments before automatic ones", () => {
    const result = allocateNotePayments(
      [A1, A2, A3],
      [
        { amountCents: 400000, invoiceId: null },
        { amountCents: 400000, invoiceId: "A1" },
      ],
    );
    expect(statuses(result)).toEqual(["PAID", "PAID", "PENDING"]);
  });

  it("treats an unknown or cancelled chosen invoice as automatic", () => {
    const cancelled = invoice("A2", 2, { cancelledAt: new Date(Date.UTC(2026, 10, 5)) });
    const result = allocateNotePayments(
      [A1, cancelled, A3],
      [
        { amountCents: 400000, invoiceId: "A2" },
        { amountCents: 100000, invoiceId: "missing" },
      ],
    );
    expect(result.has("A2")).toBe(false);
    expect(result.get("A1")?.status).toBe("PAID");
    expect(result.get("A3")).toMatchObject({ coveredCents: 100000, status: "PARTIAL" });
  });

  it("orders same-date invoices by series then numeric folio", () => {
    const nine = invoice("A9", 1, { folio: "9" });
    const ten = invoice("A10", 1, { folio: "10" });
    const result = allocateNotePayments([ten, nine], [{ amountCents: 400000, invoiceId: null }]);
    expect(result.get("A9")?.status).toBe("PAID");
    expect(result.get("A10")?.status).toBe("PENDING");
  });

  it("counts an invoice as paid when only the tolerance is missing and leaves nothing pending", () => {
    const cents = [invoice("A1", 1, { linkCents: 400001 }), invoice("A2", 2, { linkCents: 400001 }), invoice("A3", 3, { linkCents: 400001 })];
    const result = allocateNotePayments(cents, [{ amountCents: 1200000, invoiceId: null }]);
    expect(statuses(result)).toEqual(["PAID", "PAID", "PAID"]);
    expect(result.get("A3")).toMatchObject({ coveredCents: 399998, pendingCents: 0 });
  });

  it("keeps an invoice partial when more than the tolerance is missing", () => {
    const at = (missing: number) => allocateNotePayments([A1], [{ amountCents: 400000 - missing, invoiceId: null }]).get("A1");
    expect(at(100)).toMatchObject({ status: "PAID", pendingCents: 0 });
    expect(at(101)).toMatchObject({ status: "PARTIAL", pendingCents: 101 });
  });

  it("never calls an unpaid invoice paid because of the tolerance", () => {
    const tiny = invoice("A1", 1, { linkCents: 50 });
    expect(allocateNotePayments([tiny], []).get("A1")?.status).toBe("PENDING");
  });

  it("reports every invoice as pending without payments", () => {
    const result = allocateNotePayments([A1], []);
    expect(result.get("A1")).toEqual({ coveredCents: 0, pendingCents: 400000, status: "PENDING" });
  });
});

describe("summarizeNoteInvoicing", () => {
  const base = { noteTotalCents: 1160000, hasTax: true, requiresInvoice: true };

  it("adds withheld cents to the invoiced amount", () => {
    const withheld = invoice("A1", 1, { linkCents: 1147500, withheldCents: 12500 });
    const summary = summarizeNoteInvoicing({ ...base, invoices: [withheld] });
    expect(summary.invoicedCents).toBe(1160000);
    expect(summary.withheldCents).toBe(12500);
    expect(summary.toInvoice).toBe(false);
    expect(summary.warnings).toContain("Esta nota quedará con $125.00 pendientes por retención.");
  });

  it("stays to invoice while short by more than the tolerance", () => {
    const short = (cents: number) => invoice("A1", 1, { linkCents: 1160000 - cents });
    expect(summarizeNoteInvoicing({ ...base, invoices: [short(100)] }).toInvoice).toBe(false);
    expect(summarizeNoteInvoicing({ ...base, invoices: [short(101)] }).toInvoice).toBe(true);
  });

  it("is not to invoice when the note does not require an invoice", () => {
    expect(summarizeNoteInvoicing({ ...base, requiresInvoice: false, invoices: [] }).toInvoice).toBe(false);
  });

  it("is to invoice when it requires an invoice and has none", () => {
    expect(summarizeNoteInvoicing({ ...base, invoices: [] }).toInvoice).toBe(true);
  });

  it("ignores cancelled invoices", () => {
    const cancelled = invoice("A1", 1, { linkCents: 1160000, cancelledAt: new Date() });
    const summary = summarizeNoteInvoicing({ ...base, invoices: [cancelled] });
    expect(summary.invoicedCents).toBe(0);
    expect(summary.toInvoice).toBe(true);
  });

  it("warns when invoices exceed the total beyond the tolerance", () => {
    const over = invoice("A1", 1, { linkCents: 1160101 });
    expect(summarizeNoteInvoicing({ ...base, invoices: [over] }).warnings).toContain(
      "Las facturas superan el total de la nota.",
    );
    const within = invoice("A1", 1, { linkCents: 1160100 });
    expect(summarizeNoteInvoicing({ ...base, invoices: [within] }).warnings).toEqual([]);
  });

  it("warns when an invoiced note has no tax", () => {
    const summary = summarizeNoteInvoicing({ ...base, hasTax: false, invoices: [invoice("A1", 1, { linkCents: 1160000 })] });
    expect(summary.warnings).toContain("La nota tiene facturas pero ya no incluye IVA.");
  });
});
