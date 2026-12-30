import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ParsedCfdi } from "@/features/invoices/cfdi";

const { db, storeInvoiceFile, removeInvoiceFiles, parseCfdi } = vi.hoisted(() => ({
  db: {
    supplierInvoice: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    expenseSupplier: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
    expense: { create: vi.fn(), aggregate: vi.fn(), findFirst: vi.fn() },
    $queryRaw: vi.fn(),
    expenseCategoryShare: { findUnique: vi.fn() },
    $transaction: vi.fn(),
  },
  storeInvoiceFile: vi.fn(),
  removeInvoiceFiles: vi.fn(),
  parseCfdi: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/features/invoices/storage", () => ({ storeInvoiceFile, removeInvoiceFiles }));
vi.mock("@/features/invoices/domain", () => ({
  businessRfcs: () => (process.env.BUSINESS_RFCS ?? "").split(",").map((rfc) => rfc.trim().toUpperCase()).filter(Boolean),
}));
vi.mock("@/features/invoices/cfdi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/invoices/cfdi")>()),
  parseCfdi,
}));

import { cancelSupplierInvoice, paySupplierInvoice, previewSupplierInvoice, registerSupplierInvoice } from "./domain";

const cfdi: ParsedCfdi = {
  uuid: "3FA85F64-5717-4562-B3FC-2C963F66AFA6",
  series: "F",
  folio: "88",
  issuedAt: new Date("2026-11-30T16:15:00Z"),
  issuerRfc: "REF010101AAA",
  issuerName: "REFACCIONES DE PRUEBA",
  receiverRfc: "EKU9003173C9",
  receiverName: "TALLER DE PRUEBA",
  lines: [
    { description: "Tornillo", quantity: "100", unit: "H87", unitPrice: "0.083333", totalCents: 833, discountCents: 0 },
    { description: "Tuerca", quantity: "1", unit: null, unitPrice: "2.00", totalCents: 200, discountCents: 0 },
  ],
  subtotalCents: 1000000,
  totalCents: 1160000,
  withheldCents: 0,
  paymentMethod: "PPD",
};
const xml = new TextEncoder().encode("<xml/>");
const payment = { amountCents: 500000, spentAt: "2026-12-05", paymentMethod: "TRANSFER" as const, category: "PARTS_PURCHASE" as const };
const supplier = { id: "s1", name: "Refacciones", rfc: "REF010101AAA", category: "MATERIALS_PURCHASE" };

/** Suppliers that exist, looked up the way the domain does: by rfc or by name. */
function suppliers(...rows: Array<{ id: string; name: string; rfc: string | null; category: string | null }>) {
  db.expenseSupplier.findUnique.mockImplementation(async ({ where }: { where: { rfc?: string; name?: string } }) =>
    rows.find((row) => (where.rfc ? row.rfc === where.rfc : row.name === where.name)) ?? null,
  );
}

const alreadyPaid = (cents: number) => db.expense.aggregate.mockResolvedValue({ _sum: { amountCents: cents || null } });

beforeEach(() => {
  vi.clearAllMocks();
  process.env.BUSINESS_RFCS = "eku9003173c9";
  parseCfdi.mockReturnValue(cfdi);
  suppliers();
  db.supplierInvoice.findUnique.mockResolvedValue(null);
  db.supplierInvoice.create.mockResolvedValue({ id: "inv1" });
  db.supplierInvoice.update.mockResolvedValue({ id: "inv1" });
  db.supplierInvoice.updateMany.mockResolvedValue({ count: 1 });
  db.expenseSupplier.create.mockImplementation(async ({ data }: { data: object }) => ({ id: "s-new", category: null, ...data }));
  db.expenseSupplier.update.mockResolvedValue({});
  db.expense.create.mockResolvedValue({ id: "e1" });
  db.expense.findFirst.mockResolvedValue(null);
  alreadyPaid(0);
  db.expenseCategoryShare.findUnique.mockResolvedValue(null);
  db.$transaction.mockImplementation((callback: (tx: typeof db) => unknown) => callback(db));
  storeInvoiceFile.mockImplementation(async (_bytes: Uint8Array, kind: string) => `stored.${kind}`);
});

describe("previewSupplierInvoice", () => {
  it("returns the invoice and what is known about the supplier, storing nothing", async () => {
    suppliers(supplier);
    await expect(previewSupplierInvoice({ xml })).resolves.toEqual({ cfdi, supplierName: "Refacciones", knownCategory: "MATERIALS_PURCHASE", paidCents: 0, warnings: [] });
    expect(storeInvoiceFile).not.toHaveBeenCalled();
    expect(db.supplierInvoice.create).not.toHaveBeenCalled();
    expect(db.expenseSupplier.create).not.toHaveBeenCalled();
  });

  it("uses the XML name for a new supplier", async () => {
    await expect(previewSupplierInvoice({ xml })).resolves.toMatchObject({ supplierName: "REFACCIONES DE PRUEBA", knownCategory: null });
  });

  it.each([
    ["an empty business RFC list", "", cfdi, "Falta configurar los RFC del negocio."],
    ["another receiver", "OTRO010101AAA", cfdi, "El RFC receptor no pertenece al negocio."],
    ["a customer invoice", "eku9003173c9", { ...cfdi, issuerRfc: "EKU9003173C9", receiverRfc: "XEXX010101000" }, "Este RFC emisor es del negocio: es una factura de cliente, no de proveedor."],
  ])("rejects %s", async (_label, rfcs, parsed, message) => {
    process.env.BUSINESS_RFCS = rfcs;
    parseCfdi.mockReturnValue(parsed);
    await expect(previewSupplierInvoice({ xml })).rejects.toThrow(message);
  });

  it("rejects an invoice that is already registered", async () => {
    db.supplierInvoice.findUnique.mockResolvedValue({ id: "inv1", cancelledAt: null });
    await expect(previewSupplierInvoice({ xml })).rejects.toThrow("Esta factura ya está registrada.");
  });

  it("warns that a cancelled invoice will be active again", async () => {
    db.supplierInvoice.findUnique.mockResolvedValue({ id: "inv1", cancelledAt: new Date() });
    await expect(previewSupplierInvoice({ xml })).resolves.toMatchObject({ warnings: ["Esta factura estaba cancelada; se volverá a activar."] });
  });
});

describe("registerSupplierInvoice", () => {
  it("stores files, a new supplier and the lines in order, without paying", async () => {
    await expect(registerSupplierInvoice({ xml, pdf: xml, dueDate: "2026-12-30", actorId: "u1" })).resolves.toEqual({ invoiceId: "inv1" });
    expect(storeInvoiceFile).toHaveBeenCalledWith(xml, "xml", "supplier-invoices");
    expect(storeInvoiceFile).toHaveBeenCalledWith(xml, "pdf", "supplier-invoices");
    expect(db.expenseSupplier.create).toHaveBeenCalledWith({ data: { name: "REFACCIONES DE PRUEBA", rfc: "REF010101AAA", usuallyInvoiced: true } });
    expect(db.supplierInvoice.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        uuid: cfdi.uuid,
        supplierId: "s-new",
        totalCents: 1160000,
        dueDate: new Date("2026-12-30T00:00:00.000Z"),
        xmlPath: "stored.xml",
        pdfPath: "stored.pdf",
        uploadedById: "u1",
        lines: {
          create: [
            { description: "Tornillo", quantity: "100", unit: "H87", unitPrice: "0.083333", totalCents: 833, discountCents: 0, sortOrder: 0 },
            { description: "Tuerca", quantity: "1", unit: null, unitPrice: "2.00", totalCents: 200, discountCents: 0, sortOrder: 1 },
          ],
        },
      }),
    });
    expect(db.expense.create).not.toHaveBeenCalled();
  });

  it("creates the linked expense for exactly the amount given when already paid", async () => {
    suppliers(supplier);
    await registerSupplierInvoice({ xml, payment, actorId: "u1" });
    expect(db.expense.create).toHaveBeenCalledWith({
      data: {
        spentAt: new Date("2026-12-05T00:00:00.000Z"),
        amountCents: 500000,
        category: "PARTS_PURCHASE",
        invoiceStatus: "INVOICED",
        paymentMethod: "TRANSFER",
        supplier: "Refacciones",
        supplierId: "s1",
        supplierInvoiceId: "inv1",
        partsSharePercent: 100,
        createdById: "u1",
      },
      select: { id: true },
    });
  });

  it("asks for a category before storing anything when neither the payment nor the supplier has one", async () => {
    await expect(registerSupplierInvoice({ xml, payment: { ...payment, category: undefined } })).rejects.toThrow("Elige una categoría para registrar el pago.");
    expect(storeInvoiceFile).not.toHaveBeenCalled();
  });

  it.each([
    ["a zero amount", { ...payment, amountCents: 0 }, "El monto debe ser mayor que cero"],
    ["an unreadable amount", { ...payment, amountCents: Number.NaN }, "Monto inválido"],
    ["a bad date", { ...payment, spentAt: "2026-13-01" }, "Fecha inválida"],
  ])("rejects %s before storing anything", async (_label, bad, message) => {
    await expect(registerSupplierInvoice({ xml, payment: bad })).rejects.toThrow(message);
    expect(storeInvoiceFile).not.toHaveBeenCalled();
  });

  it("rejects a bad due date", async () => {
    await expect(registerSupplierInvoice({ xml, dueDate: "mañana" })).rejects.toThrow("Fecha inválida");
  });

  it("reuses the supplier with the same RFC even if the name is written differently", async () => {
    suppliers(supplier);
    await registerSupplierInvoice({ xml });
    expect(db.expenseSupplier.create).not.toHaveBeenCalled();
    expect(db.supplierInvoice.create).toHaveBeenCalledWith({ data: expect.objectContaining({ supplierId: "s1" }) });
  });

  it("gives the RFC to a supplier known only by that name", async () => {
    suppliers({ id: "s2", name: "REFACCIONES DE PRUEBA", rfc: null, category: null });
    await registerSupplierInvoice({ xml });
    expect(db.expenseSupplier.update).toHaveBeenCalledWith({ where: { id: "s2" }, data: { rfc: "REF010101AAA" } });
    expect(db.expenseSupplier.create).not.toHaveBeenCalled();
  });

  it("makes a separate supplier when the name belongs to another RFC", async () => {
    suppliers({ id: "s3", name: "REFACCIONES DE PRUEBA", rfc: "XXX010101XXX", category: null });
    await registerSupplierInvoice({ xml });
    expect(db.expenseSupplier.create).toHaveBeenCalledWith({ data: expect.objectContaining({ name: "REFACCIONES DE PRUEBA REF010101AAA", rfc: "REF010101AAA" }) });
  });

  it("reactivates a cancelled invoice, replacing its lines", async () => {
    db.supplierInvoice.findUnique.mockResolvedValue({ id: "inv1", cancelledAt: new Date() });
    await registerSupplierInvoice({ xml });
    expect(db.supplierInvoice.create).not.toHaveBeenCalled();
    expect(db.supplierInvoice.update).toHaveBeenCalledWith({
      where: { id: "inv1", cancelledAt: { not: null } },
      data: expect.objectContaining({ cancelledAt: null, lines: { deleteMany: {}, create: expect.any(Array) } }),
    });
  });

  it("reports a concurrent duplicate with the same message", async () => {
    db.supplierInvoice.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "other" });
    db.supplierInvoice.create.mockRejectedValue(Object.assign(new Error("unique"), { code: "P2002" }));
    await expect(registerSupplierInvoice({ xml })).rejects.toThrow("Esta factura ya está registrada.");
  });
});

describe("paySupplierInvoice", () => {
  const invoice = { id: "inv1", cancelledAt: null, supplier: { id: "s1", name: "Refacciones", category: null } };

  it("creates the linked expense, even above the pending balance, and remembers the chosen category", async () => {
    db.supplierInvoice.findUnique.mockResolvedValue(invoice);
    await expect(paySupplierInvoice({ ...payment, amountCents: 9_999_999, invoiceId: "inv1", expectedPaidCents: 0 })).resolves.toEqual({ expenseId: "e1" });
    expect(db.expense.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ supplierInvoiceId: "inv1", amountCents: 9_999_999 }) }));
    expect(db.expenseSupplier.update).toHaveBeenCalledWith({ where: { id: "s1" }, data: { category: "PARTS_PURCHASE" } });
  });

  it.each([
    ["a missing invoice", null, "La factura no existe."],
    ["a cancelled invoice", { ...invoice, cancelledAt: new Date() }, "La factura está cancelada."],
  ])("refuses %s", async (_label, row, message) => {
    db.supplierInvoice.findUnique.mockResolvedValue(row);
    await expect(paySupplierInvoice({ ...payment, invoiceId: "inv1", expectedPaidCents: 0 })).rejects.toThrow(message);
    expect(db.expense.create).not.toHaveBeenCalled();
  });
});

describe("cancelSupplierInvoice", () => {
  it("cancels without deleting", async () => {
    await cancelSupplierInvoice("inv1");
    expect(db.supplierInvoice.updateMany).toHaveBeenCalledWith({ where: { id: "inv1", cancelledAt: null }, data: { cancelledAt: expect.any(Date) } });
  });

  it("refuses an invoice that is missing or already cancelled", async () => {
    db.supplierInvoice.updateMany.mockResolvedValue({ count: 0 });
    await expect(cancelSupplierInvoice("inv1")).rejects.toThrow("La factura no existe o ya está cancelada.");
  });
});

describe("never counting a cost twice", () => {
  const invoice = { id: "inv1", cancelledAt: null, supplier: { id: "s1", name: "Refacciones", category: "PARTS_PURCHASE" } };

  it("refuses a repeated payment because the paid amount moved", async () => {
    db.supplierInvoice.findUnique.mockResolvedValue(invoice);
    alreadyPaid(500000);
    await expect(paySupplierInvoice({ ...payment, invoiceId: "inv1", expectedPaidCents: 0 })).rejects.toThrow(
      "El saldo de esta factura cambió. Cierra esta ventana, revisa el saldo y vuelve a intentar.",
    );
    expect(db.expense.create).not.toHaveBeenCalled();
  });

  it("locks the invoice before reading what was paid", async () => {
    db.supplierInvoice.findUnique.mockResolvedValue(invoice);
    await paySupplierInvoice({ ...payment, invoiceId: "inv1", expectedPaidCents: 0 });
    expect(db.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(db.expense.aggregate.mock.invocationCallOrder[0]);
    expect(db.expense.aggregate).toHaveBeenCalledWith({ where: { supplierInvoiceId: "inv1", deletedAt: null }, _sum: { amountCents: true } });
  });

  it("says what a cancelled invoice had already been paid", async () => {
    db.supplierInvoice.findUnique.mockResolvedValue({ id: "inv1", cancelledAt: new Date() });
    alreadyPaid(400000);
    const preview = await previewSupplierInvoice({ xml });
    expect(preview.paidCents).toBe(400000);
    expect(preview.warnings).toContain("Esta factura ya tiene $4,000.00 pagados.");
  });

  it("refuses another payment when reactivating a paid invoice", async () => {
    db.supplierInvoice.findUnique.mockResolvedValue({ id: "inv1", cancelledAt: new Date() });
    alreadyPaid(1160000);
    await expect(registerSupplierInvoice({ xml, payment })).rejects.toThrow("Esta factura ya está pagada; no registres otro pago.");
    expect(storeInvoiceFile).not.toHaveBeenCalled();
  });

  it("reactivates only a still cancelled invoice", async () => {
    db.supplierInvoice.findUnique.mockResolvedValue({ id: "inv1", cancelledAt: new Date() });
    db.supplierInvoice.update.mockRejectedValue(Object.assign(new Error("gone"), { code: "P2025" }));
    await expect(registerSupplierInvoice({ xml })).rejects.toThrow("Esta factura ya está registrada.");
    expect(db.supplierInvoice.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "inv1", cancelledAt: { not: null } } }));
  });

  it("warns about a similar expense in Gastos, saying whose it is", async () => {
    suppliers(supplier);
    db.expense.findFirst.mockResolvedValue({ amountCents: 1160000, spentAt: new Date("2026-12-02T00:00:00.000Z"), category: "PARTS_PURCHASE", supplier: "Refacciones" });
    const { warnings } = await previewSupplierInvoice({ xml });
    expect(warnings).toEqual([
      "En Gastos ya hay un gasto de $11,600.00 del 2 dic 2026 (Refacciones compradas, Refacciones). Si es esta compra, bórralo ahí y registra el pago desde esta factura para no contarlo dos veces.",
    ]);
  });

  it("looks only near the invoice date, with or without factura", async () => {
    suppliers(supplier);
    await previewSupplierInvoice({ xml });
    expect(db.expense.findFirst.mock.lastCall?.[0].where).toEqual({
      deletedAt: null,
      supplierInvoiceId: null,
      amountCents: { gte: 1159900, lte: 1160100 },
      spentAt: { gte: new Date("2026-10-16T16:15:00.000Z"), lte: new Date("2027-01-29T16:15:00.000Z") },
    });
  });

  it("records no payment if the paid amount moves while reactivating", async () => {
    db.supplierInvoice.findUnique.mockResolvedValue({ id: "inv1", cancelledAt: new Date() });
    db.expense.aggregate.mockResolvedValueOnce({ _sum: { amountCents: null } }).mockResolvedValueOnce({ _sum: { amountCents: 500000 } });
    await expect(registerSupplierInvoice({ xml, payment })).rejects.toThrow(
      "El saldo de esta factura cambió. Cierra esta ventana, revisa el saldo y vuelve a intentar.",
    );
    expect(db.expense.create).not.toHaveBeenCalled();
  });
});

describe("saving safely", () => {
  it("keeps the stored PDF and due date when reactivating without them", async () => {
    db.supplierInvoice.findUnique.mockResolvedValue({ id: "inv1", cancelledAt: new Date() });
    await registerSupplierInvoice({ xml });
    const { data } = db.supplierInvoice.update.mock.lastCall![0];
    expect(data).not.toHaveProperty("pdfPath");
    expect(data).not.toHaveProperty("dueDate");
  });

  it("tries again when two new invoices collide creating the same supplier", async () => {
    db.supplierInvoice.create.mockRejectedValueOnce(Object.assign(new Error("supplier"), { code: "P2002" }));
    await expect(registerSupplierInvoice({ xml })).resolves.toEqual({ invoiceId: "inv1" });
    expect(db.supplierInvoice.create).toHaveBeenCalledTimes(2);
    expect(removeInvoiceFiles).not.toHaveBeenCalled();
  });

  it("removes the files just stored when nothing was saved", async () => {
    db.supplierInvoice.create.mockRejectedValue(new Error("database down"));
    await expect(registerSupplierInvoice({ xml, pdf: xml })).rejects.toThrow("database down");
    expect(removeInvoiceFiles).toHaveBeenCalledWith(["stored.xml", "stored.pdf"], "supplier-invoices");
  });

  it("removes the XML when the PDF cannot be stored", async () => {
    storeInvoiceFile.mockResolvedValueOnce("stored.xml").mockRejectedValueOnce(new Error("storage"));
    await expect(registerSupplierInvoice({ xml, pdf: xml })).rejects.toThrow("storage");
    expect(removeInvoiceFiles).toHaveBeenCalledWith(["stored.xml"], "supplier-invoices");
  });
});
