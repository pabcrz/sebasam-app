import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ParsedCfdi } from "./cfdi";

const { db, getPayableNoteReadModel, storeInvoiceFile, parseCfdi } = vi.hoisted(() => {
  const db = {
    payableNote: { findUnique: vi.fn(), update: vi.fn() },
    customerInvoice: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    $transaction: vi.fn(),
  };
  return { db, getPayableNoteReadModel: vi.fn(), storeInvoiceFile: vi.fn(), parseCfdi: vi.fn() };
});

vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/features/payable-notes/domain", () => ({ getPayableNoteReadModel }));
vi.mock("./storage", () => ({ storeInvoiceFile }));
vi.mock("./cfdi", async (importOriginal) => ({ ...(await importOriginal<typeof import("./cfdi")>()), parseCfdi }));

import { InvoiceError, cancelInvoice, previewInvoice, registerInvoice, setNoteRequiresInvoice } from "./domain";

const cfdi: ParsedCfdi = {
  uuid: "3FA85F64-5717-4562-B3FC-2C963F66AFA6",
  series: "A",
  folio: "3175",
  issuedAt: new Date("2026-11-30T16:15:00Z"),
  issuerRfc: "EKU9003173C9",
  receiverRfc: "XEXX010101000",
  receiverName: "CLIENTE DE PRUEBA",
  issuerName: "TALLER DE PRUEBA",
  lines: [],
  subtotalCents: 1000000,
  totalCents: 1160000,
  withheldCents: 0,
  paymentMethod: "PUE",
};
const xml = new TextEncoder().encode("<xml/>");

function setNote(overrides: { read?: object; extra?: object } = {}) {
  getPayableNoteReadModel.mockResolvedValue({
    id: "pn1",
    status: "ISSUED",
    referenceNumber: "N-100",
    totalCents: 1160000,
    customerId: "c1",
    ...overrides.read,
  });
  db.payableNote.findUnique.mockResolvedValue({
    taxCents: 0,
    quote: { taxCents: 160000 },
    requiresInvoice: false,
    customer: { fiscalProfiles: [{ taxId: "XEXX010101000" }] },
    invoiceLinks: [],
    ...overrides.extra,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.BUSINESS_RFCS = "eku9003173c9, OTRO010101AAA";
  parseCfdi.mockReturnValue(cfdi);
  setNote();
  db.customerInvoice.findUnique.mockResolvedValue(null);
  db.customerInvoice.create.mockResolvedValue({ id: "inv1" });
  db.customerInvoice.update.mockResolvedValue({ id: "inv1" });
  db.$transaction.mockImplementation((callback: (tx: typeof db) => unknown) => callback(db));
  storeInvoiceFile.mockImplementation(async (_bytes: Uint8Array, kind: string) => `stored.${kind}`);
});

describe("previewInvoice", () => {
  it("returns the parsed invoice without warnings and stores nothing", async () => {
    await expect(previewInvoice({ payableNoteId: "pn1", xml })).resolves.toEqual({ cfdi, warnings: [] });
    expect(storeInvoiceFile).not.toHaveBeenCalled();
    expect(db.customerInvoice.create).not.toHaveBeenCalled();
  });

  it("rejects a note that is not issued", async () => {
    setNote({ read: { status: "CANCELLED" } });
    await expect(previewInvoice({ payableNoteId: "pn1", xml })).rejects.toThrow(
      "Solo se pueden facturar notas con cuenta por cobrar vigente.",
    );
  });

  it("rejects a note without tax", async () => {
    setNote({ extra: { quote: { taxCents: 0 } } });
    await expect(previewInvoice({ payableNoteId: "pn1", xml })).rejects.toThrow(
      'La nota no incluye IVA. Usa "Corregir nota" para agregarlo antes de facturar.',
    );
  });

  it("uses the note tax when the note has no quote", async () => {
    setNote({ extra: { quote: null, taxCents: 160000 } });
    await expect(previewInvoice({ payableNoteId: "pn1", xml })).resolves.toMatchObject({ warnings: [] });
  });

  it("rejects an issuer that is not the business and a missing configuration", async () => {
    parseCfdi.mockReturnValue({ ...cfdi, issuerRfc: "AAA010101AAA" });
    await expect(previewInvoice({ payableNoteId: "pn1", xml })).rejects.toThrow("El RFC emisor no pertenece al negocio.");
    process.env.BUSINESS_RFCS = "";
    await expect(previewInvoice({ payableNoteId: "pn1", xml })).rejects.toThrow("Falta configurar los RFC del negocio.");
  });

  it("rejects a UUID already registered and names the note", async () => {
    db.customerInvoice.findUnique.mockResolvedValue({
      id: "inv0",
      cancelledAt: null,
      notes: [{ payableNote: { referenceNumber: "N-007" } }],
    });
    await expect(previewInvoice({ payableNoteId: "pn1", xml })).rejects.toThrow(
      "Esta factura ya está registrada en la nota N-007.",
    );
  });

  it("warns, without blocking, when the receiver is not a fiscal profile of the customer", async () => {
    parseCfdi.mockReturnValue({ ...cfdi, receiverRfc: "ZZZ010101ZZZ" });
    const result = await previewInvoice({ payableNoteId: "pn1", xml });
    expect(result.warnings).toContain("El RFC receptor no coincide con los datos fiscales del cliente.");
  });

  it("warns when the invoices would exceed the note total", async () => {
    setNote({
      extra: {
        invoiceLinks: [
          { amountCents: 500000, invoice: { id: "i0", issuedAt: new Date(), series: null, folio: null, withheldCents: 0, cancelledAt: null } },
        ],
      },
    });
    const result = await previewInvoice({ payableNoteId: "pn1", xml });
    expect(result.warnings).toContain("Las facturas superan el total de la nota.");
  });

  it("warns about the pending balance left by a withholding", async () => {
    parseCfdi.mockReturnValue({ ...cfdi, totalCents: 1147500, withheldCents: 12500 });
    const result = await previewInvoice({ payableNoteId: "pn1", xml });
    expect(result.warnings).toEqual(["Esta nota quedará con $125.00 pendientes por retención."]);
  });
});

describe("registerInvoice", () => {
  it("stores the files, creates the invoice linked to the note and marks the note as requiring an invoice", async () => {
    const pdf = new TextEncoder().encode("%PDF-1.7");
    await expect(registerInvoice({ payableNoteId: "pn1", xml, pdf, actorId: "u1" })).resolves.toEqual({ invoiceId: "inv1" });
    expect(storeInvoiceFile).toHaveBeenCalledWith(xml, "xml");
    expect(storeInvoiceFile).toHaveBeenCalledWith(pdf, "pdf");
    expect(db.customerInvoice.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        uuid: cfdi.uuid,
        totalCents: 1160000,
        withheldCents: 0,
        paymentMethod: "PUE",
        xmlPath: "stored.xml",
        pdfPath: "stored.pdf",
        uploadedById: "u1",
        notes: { create: { payableNoteId: "pn1", amountCents: 1160000 } },
      }),
    });
    expect(db.payableNote.update).toHaveBeenCalledWith({ where: { id: "pn1" }, data: { requiresInvoice: true } });
  });

  it("registers without a PDF", async () => {
    await registerInvoice({ payableNoteId: "pn1", xml });
    expect(storeInvoiceFile).toHaveBeenCalledTimes(1);
    expect(db.customerInvoice.create).toHaveBeenCalledWith({ data: expect.objectContaining({ pdfPath: null }) });
  });

  it("answers a unique-constraint race with the duplicate error", async () => {
    db.customerInvoice.create.mockRejectedValue(Object.assign(new Error("unique"), { code: "P2002" }));
    await expect(registerInvoice({ payableNoteId: "pn1", xml })).rejects.toThrow(InvoiceError);
    await expect(registerInvoice({ payableNoteId: "pn1", xml })).rejects.toThrow("Esta factura ya está registrada.");
  });

  it("reactivates a cancelled invoice with the new link and files", async () => {
    db.customerInvoice.findUnique.mockResolvedValue({ id: "inv0", cancelledAt: new Date(), notes: [] });
    await registerInvoice({ payableNoteId: "pn1", xml });
    expect(db.customerInvoice.create).not.toHaveBeenCalled();
    expect(db.customerInvoice.update).toHaveBeenCalledWith({
      where: { id: "inv0" },
      data: expect.objectContaining({
        cancelledAt: null,
        xmlPath: "stored.xml",
        notes: { deleteMany: {}, create: { payableNoteId: "pn1", amountCents: 1160000 } },
      }),
    });
  });

  it("does not store files when validation fails", async () => {
    setNote({ read: { status: "CANCELLED" } });
    await expect(registerInvoice({ payableNoteId: "pn1", xml })).rejects.toThrow(InvoiceError);
    expect(storeInvoiceFile).not.toHaveBeenCalled();
  });
});

describe("cancelInvoice and requires-invoice", () => {
  it("cancels by setting the date and deletes nothing", async () => {
    db.customerInvoice.updateMany.mockResolvedValue({ count: 1 });
    await cancelInvoice("inv1");
    expect(db.customerInvoice.updateMany).toHaveBeenCalledWith({
      where: { id: "inv1", cancelledAt: null },
      data: { cancelledAt: expect.any(Date) },
    });
  });

  it("rejects cancelling a missing or already cancelled invoice", async () => {
    db.customerInvoice.updateMany.mockResolvedValue({ count: 0 });
    await expect(cancelInvoice("inv1")).rejects.toThrow("La factura no existe o ya está cancelada.");
  });

  it("marks and unmarks a note as requiring an invoice", async () => {
    await setNoteRequiresInvoice("pn1", false);
    expect(db.payableNote.update).toHaveBeenCalledWith({ where: { id: "pn1" }, data: { requiresInvoice: false } });
  });
});
