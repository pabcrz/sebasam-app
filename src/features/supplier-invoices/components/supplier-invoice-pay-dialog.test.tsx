import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const { paySupplierInvoiceAction } = vi.hoisted(() => ({ paySupplierInvoiceAction: vi.fn() }));
vi.mock("../actions", () => ({ paySupplierInvoiceAction }));
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import { SupplierInvoicePayDialog } from "./supplier-invoice-pay-dialog";

const onPaid = vi.fn();
const row = { id: "i1", label: "F-1", supplierName: "Refacciones", pendingCents: 250050, paidCents: 1200, supplierCategory: "PARTS_PURCHASE" as const };

beforeEach(() => {
  vi.clearAllMocks();
  paySupplierInvoiceAction.mockResolvedValue({});
});

async function open(overrides: Partial<Parameters<typeof SupplierInvoicePayDialog>[0]["row"]> = {}) {
  const user = userEvent.setup();
  render(<SupplierInvoicePayDialog row={{ ...row, ...overrides }} onPaid={onPaid} />);
  await user.click(screen.getByRole("button", { name: "Pagar factura F-1" }));
  return user;
}

describe("SupplierInvoicePayDialog", () => {
  it("defaults to the pending balance and lets you pay less", async () => {
    const user = await open();
    const amount = screen.getByLabelText("Monto pagado");
    expect(amount).toHaveValue("2500.50");
    await user.clear(amount);
    await user.type(amount, "1000");
    await user.click(screen.getByRole("button", { name: "Registrar pago" }));
    await waitFor(() => expect(onPaid).toHaveBeenCalled());
    const [id, data] = paySupplierInvoiceAction.mock.calls[0] as [string, FormData];
    expect(id).toBe("i1");
    expect(data.get("amount")).toBe("1000");
    expect(data.get("paidCents")).toBe("1200");
    expect(data.get("spentAt")).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(refresh).toHaveBeenCalled();
  });

  it("shows the supplier's usual category and requires one when there is none", async () => {
    await open();
    expect(screen.getByRole("combobox", { name: "Categoría" })).toHaveTextContent("Refacciones compradas");
    expect(screen.getByRole("button", { name: "Registrar pago" })).toBeEnabled();
  });

  it("cannot register without a category", async () => {
    await open({ supplierCategory: null });
    expect(screen.getByRole("button", { name: "Registrar pago" })).toBeDisabled();
  });

  it("shows the server's message and stays open", async () => {
    paySupplierInvoiceAction.mockResolvedValue({ error: "La factura está cancelada." });
    const user = await open();
    await user.click(screen.getByRole("button", { name: "Registrar pago" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("La factura está cancelada.");
    expect(onPaid).not.toHaveBeenCalled();
    // Refreshing now could drop the row and this dialog with its message.
    expect(refresh).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(refresh).toHaveBeenCalled();
  });
});
