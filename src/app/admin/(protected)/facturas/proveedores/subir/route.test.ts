// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireExpenseRole, previewSupplierInvoice, registerSupplierInvoice, SupplierInvoiceError } = vi.hoisted(() => ({
  requireExpenseRole: vi.fn(),
  previewSupplierInvoice: vi.fn(),
  registerSupplierInvoice: vi.fn(),
  SupplierInvoiceError: class SupplierInvoiceError extends Error {},
}));

vi.mock("@/lib/auth/session", () => ({ requireExpenseRole }));
vi.mock("@/features/supplier-invoices/domain", () => ({ previewSupplierInvoice, registerSupplierInvoice, SupplierInvoiceError }));
vi.mock("@/features/invoices/storage", () => ({ MAX_INVOICE_BYTES: 4 * 1024 * 1024 }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { revalidatePath } from "next/cache";
import { CfdiError } from "@/features/invoices/cfdi";
import { POST } from "./route";

function request(fields: Record<string, string | File>) {
  const body = new FormData();
  for (const [key, value] of Object.entries(fields)) body.set(key, value);
  return new Request("http://localhost/admin/facturas/proveedores/subir", { method: "POST", body });
}

const xmlFile = () => new File(["<xml/>"], "f.xml", { type: "text/xml" });
const pdfFile = (content = "%PDF-1.7 body") => new File([content], "f.pdf", { type: "application/pdf" });
const paid = { paid: "1", amount: "1160.50", spentAt: "2026-12-05", paymentMethod: "CASH", category: "" };

beforeEach(() => {
  vi.clearAllMocks();
  requireExpenseRole.mockResolvedValue({ profile: { id: "u1" } });
  previewSupplierInvoice.mockResolvedValue({ supplierName: "Refacciones", warnings: [] });
  registerSupplierInvoice.mockResolvedValue({ invoiceId: "inv1" });
});

describe("POST /admin/facturas/proveedores/subir", () => {
  it("returns 403 without the expense role", async () => {
    requireExpenseRole.mockRejectedValue(new Error("no"));
    expect((await POST(request({ xml: xmlFile() }))).status).toBe(403);
    expect(previewSupplierInvoice).not.toHaveBeenCalled();
  });

  it.each([
    ["no XML", {}, "Falta el archivo XML."],
    ["files over 4 MB", { xml: xmlFile(), pdf: pdfFile("%PDF" + "a".repeat(4 * 1024 * 1024)) }, "Los archivos pesan más de 4 MB."],
    ["a fake PDF", { xml: xmlFile(), pdf: pdfFile("hola") }, "El PDF no es válido."],
    ["a paid invoice without a valid amount", { xml: xmlFile(), confirm: "1", ...paid, amount: "" }, "Monto inválido"],
  ])("rejects %s", async (_label, fields, error) => {
    const response = await POST(request(fields as Record<string, string | File>));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error });
    expect(registerSupplierInvoice).not.toHaveBeenCalled();
  });

  it("previews without confirm and registers nothing", async () => {
    const response = await POST(request({ xml: xmlFile() }));
    expect(await response.json()).toEqual({ preview: { supplierName: "Refacciones", warnings: [] } });
    expect(registerSupplierInvoice).not.toHaveBeenCalled();
  });

  it("registers with due date and payment, and refreshes both pages", async () => {
    const response = await POST(request({ xml: xmlFile(), confirm: "1", dueDate: "2026-12-30", ...paid }));
    expect(await response.json()).toEqual({ invoiceId: "inv1" });
    expect(registerSupplierInvoice).toHaveBeenCalledWith({
      xml: expect.any(Uint8Array),
      pdf: undefined,
      dueDate: "2026-12-30",
      payment: { amountCents: 116050, spentAt: "2026-12-05", paymentMethod: "CASH", category: undefined },
      actorId: "u1",
    });
    expect(revalidatePath).toHaveBeenCalledWith("/admin/facturas/proveedores");
    expect(revalidatePath).toHaveBeenCalledWith("/admin/balance");
  });

  it("registers without payment when not marked as paid", async () => {
    await POST(request({ xml: xmlFile(), confirm: "1", amount: "10", spentAt: "2026-12-05" }));
    expect(registerSupplierInvoice).toHaveBeenCalledWith(expect.objectContaining({ payment: undefined, dueDate: null }));
  });

  it.each([new SupplierInvoiceError("Esta factura ya está registrada."), new CfdiError("El XML no está timbrado.")])(
    "answers 400 with the message of %s",
    async (error) => {
      previewSupplierInvoice.mockRejectedValue(error);
      const response = await POST(request({ xml: xmlFile() }));
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: error.message });
    },
  );
});
