import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { SupplierInvoiceRow } from "../queries";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("../actions", () => ({ cancelSupplierInvoiceAction: vi.fn() }));
vi.mock("./supplier-invoice-pay-dialog", () => ({
  SupplierInvoicePayDialog: ({ onPaid }: { onPaid: () => void }) => <button type="button" onClick={onPaid}>pay</button>,
}));

import { SupplierInvoiceList } from "./supplier-invoice-list";

const row: SupplierInvoiceRow = {
  id: "i1", supplierId: "s1", supplierName: "Refacciones", supplierCategory: null, label: "F-1",
  issuedAt: new Date("2026-11-30T16:00:00Z"), dueDate: null, totalCents: 400000, paidCents: 100000,
  pendingCents: 300000, status: "PARTIAL", overdue: false, hasPdf: false,
};

describe("SupplierInvoiceList", () => {
  it("keeps the confirmation after the last row leaves the filter", async () => {
    const user = userEvent.setup();
    const view = render(<SupplierInvoiceList rows={[row]} emptyMessage="Sin facturas" />);
    await user.click(screen.getByRole("button", { name: "pay" }));
    view.rerender(<SupplierInvoiceList rows={[]} emptyMessage="Sin facturas" />);
    expect(screen.getByRole("status")).toHaveTextContent("Pago registrado.");
    expect(screen.getByText("Sin facturas")).toBeInTheDocument();
  });

  it("warns that payments stay behind when cancelling a paid invoice", async () => {
    const user = userEvent.setup();
    render(<SupplierInvoiceList rows={[row]} emptyMessage="Sin facturas" />);
    await user.click(screen.getByRole("button", { name: "Cancelar factura F-1" }));
    expect(screen.getByText(/Tiene \$1,000\.00 pagados: si vas a subir la factura corregida/)).toBeInTheDocument();
  });
});
