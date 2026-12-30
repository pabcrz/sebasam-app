import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const { listSupplierInvoices, cancelSupplierInvoiceAction } = vi.hoisted(() => ({
  listSupplierInvoices: vi.fn(),
  cancelSupplierInvoiceAction: vi.fn(),
}));
vi.mock("@/features/supplier-invoices/queries", () => ({ listSupplierInvoices }));
vi.mock("@/features/supplier-invoices/actions", () => ({ cancelSupplierInvoiceAction, paySupplierInvoiceAction: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import ProveedoresPage from "./page";

const base = { supplierId: "s1", issuedAt: new Date("2026-11-30T16:00:00Z"), dueDate: null, paidCents: 0, overdue: false, hasPdf: false };
const rows = [
  { ...base, id: "i1", supplierName: "Refacciones", label: "F-1", totalCents: 400000, pendingCents: 400000, status: "PENDING", overdue: true, dueDate: new Date("2026-12-01T00:00:00Z"), hasPdf: true },
  { ...base, id: "i2", supplierName: "Tornillos", label: "F-2", totalCents: 100000, paidCents: 100000, pendingCents: 0, status: "PAID" },
];
const result = {
  rows,
  page: 1,
  hasNextPage: true,
  pendingCents: 400000,
  bySupplier: [{ supplierId: "s1", supplierName: "Refacciones", pendingCents: 400000, invoices: 1 }],
};

async function renderPage(search: Record<string, string> = {}) {
  render(await ProveedoresPage({ searchParams: Promise.resolve(search) }));
}

beforeEach(() => {
  vi.clearAllMocks();
  listSupplierInvoices.mockResolvedValue(result);
  cancelSupplierInvoiceAction.mockResolvedValue(undefined);
});

describe("ProveedoresPage", () => {
  it("shows what is owed in total and per supplier", async () => {
    await renderPage();
    expect(screen.getByText("Por pagar")).toBeInTheDocument();
    const balances = screen.getByRole("list", { name: "Lo que se debe por proveedor" });
    expect(within(balances).getByText("Refacciones")).toBeInTheDocument();
    expect(within(balances).getByText("$4,000.00")).toBeInTheDocument();
  });

  it("marks only overdue invoices and links their files", async () => {
    await renderPage();
    const overdue = screen.getByRole("listitem", { name: "Refacciones, factura F-1" });
    expect(within(overdue).getByText("Vencida")).toBeInTheDocument();
    expect(within(overdue).getByRole("link", { name: "XML" })).toHaveAttribute("href", "/admin/facturas/proveedores/i1/xml");
    expect(within(overdue).getByRole("link", { name: "PDF" })).toHaveAttribute("href", "/admin/facturas/proveedores/i1/pdf");
    const paid = screen.getByRole("listitem", { name: "Tornillos, factura F-2" });
    expect(within(paid).getByText("Pagada")).toBeInTheDocument();
    expect(within(paid).queryByText("Vencida")).not.toBeInTheDocument();
    expect(within(paid).queryByRole("link", { name: "PDF" })).not.toBeInTheDocument();
  });

  it("passes the filters to the query and keeps them in the links", async () => {
    await renderPage({ status: "overdue", q: "ref", page: "2" });
    expect(listSupplierInvoices).toHaveBeenCalledWith({ status: "overdue", search: "ref", page: 2 });
    expect(screen.getByRole("link", { name: "Pendientes" })).toHaveAttribute("href", "/admin/facturas/proveedores?status=pending&q=ref");
    expect(screen.getByRole("link", { name: "Vencidas" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Página siguiente" })).toHaveAttribute("href", "/admin/facturas/proveedores?status=overdue&q=ref&page=2");
  });

  it("marks the suppliers tab as current", async () => {
    await renderPage();
    const tabs = screen.getByRole("navigation", { name: "Tipo de factura" });
    expect(within(tabs).getByRole("link", { name: "Proveedores" })).toHaveAttribute("aria-current", "page");
    expect(within(tabs).getByRole("link", { name: "Clientes" })).toHaveAttribute("href", "/admin/facturas");
  });

  it("cancels only after confirming", async () => {
    await renderPage();
    await userEvent.click(screen.getByRole("button", { name: "Cancelar factura F-1" }));
    expect(cancelSupplierInvoiceAction).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Cancelar factura" }));
    expect(cancelSupplierInvoiceAction).toHaveBeenCalledWith("i1");
  });

  it("offers to upload, and to pay only what is not paid", async () => {
    await renderPage();
    expect(screen.getByRole("button", { name: "Subir factura" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pagar factura F-1" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Pagar factura F-2" })).not.toBeInTheDocument();
  });

  it("says so when there are no invoices yet", async () => {
    listSupplierInvoices.mockResolvedValue({ rows: [], page: 1, hasNextPage: false, pendingCents: 0, bySupplier: [] });
    await renderPage();
    expect(screen.getByText("Aún no hay facturas de proveedores.")).toBeInTheDocument();
  });
});
