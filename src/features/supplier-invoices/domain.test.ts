import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ParsedCfdi } from "@/features/invoices/cfdi";

const { db, storeInvoiceFile, parseCfdi } = vi.hoisted(() => ({
  db: {
    supplierInvoice: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    expenseSupplier: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
    expense: { create: vi.fn() },
    expenseCategoryShare: { findUnique: vi.fn() },
    $transaction: vi.fn(),
  },
  storeInvoiceFile: vi.fn(),
  parseCfdi: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/features/invoices/storage", () => ({ storeInvoiceFile }));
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
    { description: "Tornillo", quantity: "100", unit: "H87", unitPrice: "0.083333", totalCents: 833 },
    { description: "Tuerca", quantity: "1", unit: null, unitPrice: "2.00", totalCents: 200 },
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
  db.expenseCategoryShare.findUnique.mockResolvedValue(null);
  db.$transaction.mockImplementation((callback: (tx: typeof db) => unknown) => callback(db));
  storeInvoiceFile.mockImplementation(async (_bytes: Uint8Array, kind: string) => `stored.${kind}`);
});

describe("previewSupplierInvoice", () => {
  it("returns the invoice and what is known about the supplier, storing nothing", async () => {
    suppliers(supplier);
    await expect(previewSupplierInvoice({ xml })).resolves.toEqual({ cfdi, supplierName: "Refacciones", knownCategory: "MATERIALS_PURCHASE", warnings: [] });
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
            { description: "Tornillo", quantity: "100", unit: "H87", unitPrice: "0.083333", totalCents: 833, sortOrder: 0 },
            { description: "Tuerca", quantity: "1", unit: null, unitPrice: "2.00", totalCents: 200, sortOrder: 1 },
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
      where: { id: "inv1" },
      data: expect.objectContaining({ cancelledAt: null, lines: { deleteMany: {}, create: expect.any(Array) } }),
    });
  });

  it("reports a concurrent duplicate with the same message", async () => {
    db.supplierInvoice.create.mockRejectedValue(Object.assign(new Error("unique"), { code: "P2002" }));
    await expect(registerSupplierInvoice({ xml })).rejects.toThrow("Esta factura ya está registrada.");
  });
});

describe("paySupplierInvoice", () => {
  const invoice = { id: "inv1", cancelledAt: null, supplier: { id: "s1", name: "Refacciones", category: null } };

  it("creates the linked expense, even above the pending balance, and remembers the chosen category", async () => {
    db.supplierInvoice.findUnique.mockResolvedValue(invoice);
    await expect(paySupplierInvoice({ ...payment, amountCents: 9_999_999, invoiceId: "inv1" })).resolves.toEqual({ expenseId: "e1" });
    expect(db.expense.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ supplierInvoiceId: "inv1", amountCents: 9_999_999 }) }));
    expect(db.expenseSupplier.update).toHaveBeenCalledWith({ where: { id: "s1" }, data: { category: "PARTS_PURCHASE" } });
  });

  it.each([
    ["a missing invoice", null, "La factura no existe."],
    ["a cancelled invoice", { ...invoice, cancelledAt: new Date() }, "La factura está cancelada."],
  ])("refuses %s", async (_label, row, message) => {
    db.supplierInvoice.findUnique.mockResolvedValue(row);
    await expect(paySupplierInvoice({ ...payment, invoiceId: "inv1" })).rejects.toThrow(message);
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
