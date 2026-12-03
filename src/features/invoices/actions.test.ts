import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireOperationalRole, revalidatePath, cancelInvoice, setNoteRequiresInvoice } = vi.hoisted(() => ({
  requireOperationalRole: vi.fn(),
  revalidatePath: vi.fn(),
  cancelInvoice: vi.fn(),
  setNoteRequiresInvoice: vi.fn(),
}));

vi.mock("@/lib/auth/session", () => ({ requireOperationalRole }));
vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("./domain", () => ({ cancelInvoice, setNoteRequiresInvoice }));

import { cancelInvoiceAction, setRequiresInvoiceAction } from "./actions";

beforeEach(() => {
  vi.clearAllMocks();
  requireOperationalRole.mockResolvedValue({ profile: { id: "u1" } });
});

describe("invoice actions", () => {
  it("cancels after checking the role and refreshes the notes and invoices pages", async () => {
    await cancelInvoiceAction("inv1");
    expect(requireOperationalRole).toHaveBeenCalledTimes(1);
    expect(cancelInvoice).toHaveBeenCalledWith("inv1");
    expect(revalidatePath).toHaveBeenCalledWith("/admin/notas");
    expect(revalidatePath).toHaveBeenCalledWith("/admin/facturas");
  });

  it("marks a note as requiring an invoice", async () => {
    await setRequiresInvoiceAction("pn1", true);
    expect(setNoteRequiresInvoice).toHaveBeenCalledWith("pn1", true);
    expect(revalidatePath).toHaveBeenCalledWith("/admin/notas");
  });

  it("does nothing when the role check fails", async () => {
    requireOperationalRole.mockRejectedValue(new Error("No autorizado"));
    await expect(cancelInvoiceAction("inv1")).rejects.toThrow("No autorizado");
    await expect(setRequiresInvoiceAction("pn1", true)).rejects.toThrow("No autorizado");
    expect(cancelInvoice).not.toHaveBeenCalled();
    expect(setNoteRequiresInvoice).not.toHaveBeenCalled();
  });
});
