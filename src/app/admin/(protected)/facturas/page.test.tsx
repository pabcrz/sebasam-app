import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";

const { listInvoicing } = vi.hoisted(() => ({ listInvoicing: vi.fn() }));
vi.mock("@/features/invoices/queries", () => ({ listInvoicing }));

import FacturasPage from "./page";

const rows = [
  { payableNoteId: "n3", noteReference: "N-003", noteMonth: "2026-11", customerName: "Taller Tres", invoiceId: null, folio: null, totalCents: 500000, pendingCents: 500000, status: "TO_INVOICE" },
  { payableNoteId: "n2", noteReference: "N-002", noteMonth: "2026-10", customerName: "Flotilla Dos", invoiceId: "i1", folio: "A-11", totalCents: 400000, pendingCents: 300000, status: "PARTIAL" },
  { payableNoteId: "n1", noteReference: "N-001", noteMonth: "2026-11", customerName: "Transportes Uno", invoiceId: "i2", folio: "A-10", totalCents: 1160000, pendingCents: 0, status: "PAID" },
];

const result = { rows, hasNextPage: false, page: 1, pendingCents: 300000 };

async function renderPage(search: Record<string, string> = {}) {
  render(await FacturasPage({ searchParams: Promise.resolve(search) }));
}

beforeEach(() => {
  vi.clearAllMocks();
  listInvoicing.mockResolvedValue(result);
});

describe("FacturasPage", () => {
  it("shows the pending total and a row per invoice or note to invoice", async () => {
    await renderPage();
    expect(screen.getByText("$3,000.00")).toBeInTheDocument();

    const toInvoice = screen.getByRole("listitem", { name: "Taller Tres, Por facturar" });
    expect(within(toInvoice).getByText("Por facturar")).toBeInTheDocument();
    expect(within(toInvoice).getByText("$5,000.00")).toBeInTheDocument();

    const partial = screen.getByRole("listitem", { name: "Flotilla Dos, factura A-11" });
    expect(within(partial).getByText("Parcial")).toBeInTheDocument();
    expect(within(partial).getByText("Por cobrar $3,000.00")).toBeInTheDocument();

    const paid = screen.getByRole("listitem", { name: "Transportes Uno, factura A-10" });
    expect(within(paid).getByText("Pagada")).toBeInTheDocument();
    expect(within(paid).queryByText(/Por cobrar/)).not.toBeInTheDocument();
  });

  it("shows the tabs with customers as current", async () => {
    await renderPage();
    const tabs = screen.getByRole("navigation", { name: "Tipo de factura" });
    expect(within(tabs).getByRole("link", { name: "Clientes" })).toHaveAttribute("aria-current", "page");
    expect(within(tabs).getByRole("link", { name: "Proveedores" })).toHaveAttribute("href", "/admin/facturas/proveedores");
  });

  it("opens each note in the month it belongs to", async () => {
    await renderPage();
    const link = within(screen.getByRole("listitem", { name: "Flotilla Dos, factura A-11" })).getByRole("link", { name: "Nota N-002" });
    const url = new URL(link.getAttribute("href")!, "http://fixture");
    expect(url.pathname).toBe("/admin/notas");
    expect(Object.fromEntries(url.searchParams)).toEqual({ mode: "month", anchor: "2026-10", number: "N-002" });
  });

  it("passes the parsed filters and falls back on invalid ones", async () => {
    await renderPage({ status: "paid", q: " uno ", page: "2" });
    expect(listInvoicing).toHaveBeenLastCalledWith({ status: "paid", search: "uno", page: 2 });
    await renderPage({ status: "hacker", page: "-4" });
    expect(listInvoicing).toHaveBeenLastCalledWith({ status: "all", search: undefined, page: 1 });
  });

  it("marks the active filter and keeps the search when switching", async () => {
    await renderPage({ status: "pending", q: "uno" });
    const active = screen.getByRole("link", { name: "Pendientes" });
    expect(active).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Todas" })).not.toHaveAttribute("aria-current");
    const params = new URL(screen.getByRole("link", { name: "Por facturar" }).getAttribute("href")!, "http://fixture").searchParams;
    expect(Object.fromEntries(params)).toEqual({ status: "to-invoice", q: "uno" });
    expect(screen.getByRole("searchbox", { name: "Buscar facturas" })).toHaveValue("uno");
  });

  it("shows an empty state", async () => {
    listInvoicing.mockResolvedValue({ rows: [], hasNextPage: false, page: 1, pendingCents: 0 });
    await renderPage();
    expect(screen.getByText("No hay facturas con estos filtros.")).toBeInTheDocument();
  });

  it("links to the previous and next pages", async () => {
    listInvoicing.mockResolvedValue({ ...result, hasNextPage: true, page: 2 });
    await renderPage({ page: "2", status: "paid" });
    const next = new URL(screen.getByRole("link", { name: "Página siguiente" }).getAttribute("href")!, "http://fixture").searchParams;
    expect(Object.fromEntries(next)).toEqual({ status: "paid", page: "3" });
    const previous = new URL(screen.getByRole("link", { name: "Página anterior" }).getAttribute("href")!, "http://fixture").searchParams;
    expect(Object.fromEntries(previous)).toEqual({ status: "paid" });
  });
});
