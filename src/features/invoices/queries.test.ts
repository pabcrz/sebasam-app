import { beforeEach, describe, expect, it, vi } from "vitest";

const { db } = vi.hoisted(() => ({
  db: {
    payableNote: { findMany: vi.fn() },
    customerInvoiceNote: { findMany: vi.fn() },
    paymentApplication: { findMany: vi.fn() },
  },
}));

vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/auth/session", () => ({ requireOperationalRole: vi.fn().mockResolvedValue({}) }));

import { getNoteInvoicing } from "./queries";

const note = (id: string, overrides: object = {}) => ({
  id,
  totalCents: 1160000,
  taxCents: 160000,
  requiresInvoice: true,
  workOrderId: null,
  quote: null,
  ...overrides,
});

const link = (payableNoteId: string, invoiceId: string, day: number, amountCents = 400000, invoiceOverrides: object = {}) => ({
  payableNoteId,
  amountCents,
  invoice: {
    id: invoiceId,
    uuid: `UUID-${invoiceId}`,
    series: "A",
    folio: invoiceId.replace(/\D/g, ""),
    issuedAt: new Date(Date.UTC(2026, 10, day)),
    totalCents: amountCents,
    withheldCents: 0,
    paymentMethod: "PUE",
    pdfPath: null,
    cancelledAt: null,
    ...invoiceOverrides,
  },
});

beforeEach(() => {
  vi.clearAllMocks();
  db.payableNote.findMany.mockResolvedValue([note("n1"), note("n2", { requiresInvoice: false })]);
  db.customerInvoiceNote.findMany.mockResolvedValue([
    link("n1", "A1", 1),
    link("n1", "A2", 2),
    link("n1", "A3", 3, 400000, { pdfPath: "x.pdf" }),
  ]);
  db.paymentApplication.findMany.mockResolvedValue([]);
});

describe("getNoteInvoicing", () => {
  it("runs a constant number of queries however many notes it gets", async () => {
    await getNoteInvoicing(["n1", "n2"]);
    expect(db.payableNote.findMany).toHaveBeenCalledTimes(1);
    expect(db.customerInvoiceNote.findMany).toHaveBeenCalledTimes(1);
    expect(db.paymentApplication.findMany).toHaveBeenCalledTimes(1);
  });

  it("returns nothing and queries nothing without notes", async () => {
    await expect(getNoteInvoicing([])).resolves.toEqual(new Map());
    expect(db.payableNote.findMany).not.toHaveBeenCalled();
  });

  it("only counts active applications of paid, unreversed payments", async () => {
    await getNoteInvoicing(["n1"]);
    expect(db.paymentApplication.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ reversedAt: null, payment: { status: "PAID", reversedAt: null } }),
      }),
    );
  });

  it("derives each invoice status from the chosen invoice and then the oldest", async () => {
    db.paymentApplication.findMany.mockResolvedValue([
      { payableNoteId: "n1", amountCents: 400000, payment: { invoiceId: "A2" } },
      { payableNoteId: "n1", amountCents: 100000, payment: { invoiceId: null } },
    ]);
    const result = (await getNoteInvoicing(["n1"])).get("n1")!;
    expect(result.invoices.map((invoice) => [invoice.id, invoice.status])).toEqual([
      ["A1", "PARTIAL"],
      ["A2", "PAID"],
      ["A3", "PENDING"],
    ]);
    expect(result.invoices.find((invoice) => invoice.id === "A3")).toMatchObject({ hasPdf: true, paymentMethod: "PUE" });
  });

  it("summarizes the invoicing of the note", async () => {
    const result = (await getNoteInvoicing(["n1", "n2"])).get("n1")!;
    expect(result).toMatchObject({
      payableNoteId: "n1",
      noteTotalCents: 1160000,
      hasTax: true,
      requiresInvoice: true,
      invoicedCents: 1200000,
      toInvoice: false,
    });
    expect(result.warnings).toContain("Las facturas superan el total de la nota.");
    expect((await getNoteInvoicing(["n1", "n2"])).get("n2")).toMatchObject({ invoices: [], toInvoice: false });
  });

  it("leaves cancelled invoices out", async () => {
    db.customerInvoiceNote.findMany.mockResolvedValue([link("n1", "A1", 1, 1160000, { cancelledAt: new Date() })]);
    const result = (await getNoteInvoicing(["n1"])).get("n1")!;
    expect(result.invoices).toEqual([]);
    expect(result.toInvoice).toBe(true);
  });

  it("uses the settlement total of a note with a quote and the note tax otherwise", async () => {
    db.payableNote.findMany.mockResolvedValue([
      note("n1", {
        workOrderId: "wo1",
        taxCents: 0,
        quote: { subtotalCents: 10000, discountCents: 0, taxCents: 1600, totalCents: 11600, taxEnabled: true, items: [{ quantity: 1, unitPriceCents: 10000 }], settlementAgreement: null },
      }),
      note("n2", { taxCents: 0 }),
    ]);
    db.customerInvoiceNote.findMany.mockResolvedValue([]);
    const result = await getNoteInvoicing(["n1", "n2"]);
    expect(result.get("n1")).toMatchObject({ noteTotalCents: 11600, hasTax: true });
    expect(result.get("n2")).toMatchObject({ noteTotalCents: 1160000, hasTax: false });
  });
});
