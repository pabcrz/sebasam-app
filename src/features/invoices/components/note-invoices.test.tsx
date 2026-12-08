import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { NoteInvoicing } from "../queries";

const { cancelInvoiceAction, setRequiresInvoiceAction, refresh } = vi.hoisted(() => ({
  cancelInvoiceAction: vi.fn().mockResolvedValue(undefined),
  setRequiresInvoiceAction: vi.fn().mockResolvedValue(undefined),
  refresh: vi.fn(),
}));

vi.mock("../actions", () => ({ cancelInvoiceAction, setRequiresInvoiceAction }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import { NoteInvoices } from "./note-invoices";

function invoicing(overrides: Partial<NoteInvoicing> = {}): NoteInvoicing {
  return {
    payableNoteId: "pn1",
    noteTotalCents: 1160000,
    hasTax: true,
    requiresInvoice: true,
    invoicedCents: 800000,
    toInvoice: true,
    warnings: [],
    invoices: [
      {
        id: "inv1",
        uuid: "UUID-1",
        series: "A",
        folio: "3175",
        issuedAt: new Date("2026-11-30T16:15:00Z"),
        linkCents: 400000,
        totalCents: 400000,
        withheldCents: 0,
        cancelledAt: null,
        paymentMethod: "PPD",
        hasPdf: true,
        coveredCents: 400000,
        pendingCents: 0,
        status: "PAID",
      },
      {
        id: "inv2",
        uuid: "UUID-2",
        series: "A",
        folio: "3176",
        issuedAt: new Date("2026-11-30T16:20:00Z"),
        linkCents: 400000,
        totalCents: 400000,
        withheldCents: 0,
        cancelledAt: null,
        paymentMethod: "PUE",
        hasPdf: false,
        coveredCents: 100000,
        pendingCents: 300000,
        status: "PARTIAL",
      },
    ],
    ...overrides,
  };
}

beforeEach(() => vi.clearAllMocks());

describe("NoteInvoices", () => {
  it("shows what has been invoiced and each invoice with its status", () => {
    render(<NoteInvoices invoicing={invoicing()} />);
    expect(screen.getByRole("heading", { name: "Facturas" })).toBeInTheDocument();
    expect(screen.getByText("Facturado $8,000.00 de $11,600.00")).toBeInTheDocument();
    expect(screen.getByText("Por facturar")).toBeInTheDocument();
    const first = screen.getByRole("listitem", { name: "Factura A-3175" });
    expect(within(first).getByText("Pagada")).toBeInTheDocument();
    expect(within(first).getByText("PPD")).toBeInTheDocument();
    expect(within(first).getByRole("link", { name: "XML" })).toHaveAttribute("href", "/admin/facturas/inv1/xml");
    expect(within(first).getByRole("link", { name: "PDF" })).toHaveAttribute("href", "/admin/facturas/inv1/pdf");
    const second = screen.getByRole("listitem", { name: "Factura A-3176" });
    expect(within(second).getByText("Parcial")).toBeInTheDocument();
    expect(within(second).queryByRole("link", { name: "PDF" })).not.toBeInTheDocument();
  });

  it("shows a pending badge and the warnings", () => {
    const base = invoicing();
    render(
      <NoteInvoices
        invoicing={invoicing({
          warnings: ["Las facturas superan el total de la nota."],
          invoices: [{ ...base.invoices[1], status: "PENDING", coveredCents: 0, pendingCents: 400000 }],
        })}
      />,
    );
    expect(screen.getByText("Pendiente")).toBeInTheDocument();
    expect(screen.getByText("Las facturas superan el total de la nota.")).toBeInTheDocument();
  });

  it("hides Por facturar when nothing is missing", () => {
    render(<NoteInvoices invoicing={invoicing({ toInvoice: false })} />);
    expect(screen.queryByText("Por facturar")).not.toBeInTheDocument();
  });

  it("toggles whether the note requires an invoice", async () => {
    const user = userEvent.setup();
    render(<NoteInvoices invoicing={invoicing({ requiresInvoice: false, toInvoice: false })} />);
    const checkbox = screen.getByRole("checkbox", { name: "Requiere factura" });
    expect(checkbox).not.toBeChecked();
    await user.click(checkbox);
    expect(setRequiresInvoiceAction).toHaveBeenCalledWith("pn1", true);
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("offers to add an invoice only when the note has tax", () => {
    const { rerender } = render(<NoteInvoices invoicing={invoicing()} />);
    expect(screen.getByRole("button", { name: "Agregar factura" })).toBeInTheDocument();
    rerender(<NoteInvoices invoicing={invoicing({ hasTax: false })} />);
    expect(screen.queryByRole("button", { name: "Agregar factura" })).not.toBeInTheDocument();
    expect(
      screen.getByText('Esta nota no incluye IVA. Usa "Corregir nota" para agregarlo antes de facturar.'),
    ).toBeInTheDocument();
  });

  it("asks for confirmation before cancelling an invoice", async () => {
    const user = userEvent.setup();
    render(<NoteInvoices invoicing={invoicing()} />);
    await user.click(screen.getByRole("button", { name: "Cancelar factura A-3176" }));
    expect(cancelInvoiceAction).not.toHaveBeenCalled();
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancelar factura" }));
    await waitFor(() => expect(cancelInvoiceAction).toHaveBeenCalledWith("inv2"));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("works for a note with no invoices yet", () => {
    render(<NoteInvoices invoicing={invoicing({ invoices: [], invoicedCents: 0 })} />);
    expect(screen.getByText("Facturado $0.00 de $11,600.00")).toBeInTheDocument();
    expect(screen.getByText("Todavía no hay facturas en esta nota.")).toBeInTheDocument();
  });
});
