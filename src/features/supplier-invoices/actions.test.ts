import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireExpenseRole, paySupplierInvoice, cancelSupplierInvoice, SupplierInvoiceError } = vi.hoisted(() => ({
  requireExpenseRole: vi.fn(),
  paySupplierInvoice: vi.fn(),
  cancelSupplierInvoice: vi.fn(),
  SupplierInvoiceError: class SupplierInvoiceError extends Error {},
}));

vi.mock("@/lib/auth/session", () => ({ requireExpenseRole }));
vi.mock("./domain", () => ({ paySupplierInvoice, cancelSupplierInvoice, SupplierInvoiceError }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { revalidatePath } from "next/cache";
import { cancelSupplierInvoiceAction, paySupplierInvoiceAction } from "./actions";

function form(fields: Record<string, string> = {}) {
  const data = new FormData();
  for (const [key, value] of Object.entries({ amount: "500", spentAt: "2026-12-05", paymentMethod: "", category: "OTHER", paidCents: "1200", ...fields })) data.set(key, value);
  return data;
}

beforeEach(() => {
  vi.clearAllMocks();
  requireExpenseRole.mockResolvedValue({ profile: { id: "u1" } });
  paySupplierInvoice.mockResolvedValue({ expenseId: "e1" });
});

describe("supplier invoice actions", () => {
  it("pays with the amount read in pesos and refreshes both pages", async () => {
    await expect(paySupplierInvoiceAction("inv1", form())).resolves.toEqual({});
    expect(paySupplierInvoice).toHaveBeenCalledWith({ invoiceId: "inv1", amountCents: 50000, spentAt: "2026-12-05", paymentMethod: null, category: "OTHER", expectedPaidCents: 1200, actorId: "u1" });
    expect(revalidatePath).toHaveBeenCalledWith("/admin/facturas/proveedores");
    expect(revalidatePath).toHaveBeenCalledWith("/admin/balance");
  });

  it("never reads a missing paid amount as zero", async () => {
    await paySupplierInvoiceAction("inv1", form({ paidCents: "" }));
    expect(paySupplierInvoice.mock.lastCall?.[0].expectedPaidCents).toBeNaN();
  });

  it("returns the domain message instead of throwing", async () => {
    paySupplierInvoice.mockRejectedValue(new SupplierInvoiceError("La factura está cancelada."));
    await expect(paySupplierInvoiceAction("inv1", form())).resolves.toEqual({ error: "La factura está cancelada." });
  });

  it("cancels and refreshes", async () => {
    await cancelSupplierInvoiceAction("inv1");
    expect(cancelSupplierInvoice).toHaveBeenCalledWith("inv1");
    expect(revalidatePath).toHaveBeenCalledWith("/admin/facturas/proveedores");
  });

  it.each([
    ["pay", () => paySupplierInvoiceAction("inv1", form())],
    ["cancel", () => cancelSupplierInvoiceAction("inv1")],
  ])("requires the expense role to %s", async (_label, run) => {
    requireExpenseRole.mockRejectedValue(new Error("forbidden"));
    await expect(run()).rejects.toThrow("forbidden");
    expect(paySupplierInvoice).not.toHaveBeenCalled();
    expect(cancelSupplierInvoice).not.toHaveBeenCalled();
  });
});
