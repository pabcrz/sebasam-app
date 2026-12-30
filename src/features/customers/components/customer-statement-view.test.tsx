import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CustomerDetailedStatement } from "../customer-statement-queries";
import { CustomerStatementView } from "./customer-statement-view";

const { pushMock, printDocumentUrl } = vi.hoisted(() => ({ pushMock: vi.fn(), printDocumentUrl: vi.fn() }));

vi.mock("@/features/quotes/lib/print-document", () => ({ printDocumentUrl }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), replace: pushMock, push: vi.fn() }),
}));

vi.mock("@/features/payments/actions", () => ({
  applyCustomerCreditAction: vi.fn(),
}));

describe("CustomerStatementView", () => {
  const baseStatement: CustomerDetailedStatement = {
    customer: {
      id: "cust-1",
      name: "Transportes del Norte",
      commercialName: "Transportes del Norte S.A.",
      legalName: "Transportes del Norte S.A. de C.V.",
      email: "contacto@tdn.com",
      phone: "5551234567",
      address: "Av. Central 123",
      rfc: "TDN010101ABC",
    },
    emissionDate: new Date("2026-08-15T18:00:00Z"),
    view: "pending",
    period: "month",
    anchor: "2026-08-01",
    rangeLabel: "Cartera pendiente",
    availableCreditCents: 15000, // $150.00
    availableCreditAtCutoffCents: 15000,
    paymentActivity: [],
    summary: {
      initialBalanceCents: 0,
      periodChargesCents: 20000,
      periodPaymentsCents: 0,
      finalBalanceCents: 20000,
      overdueBalanceCents: 0,
    },
    notes: [
      {
        id: "wo-1",
        number: "OT-001",
        workOrderId: "wo-1",
        quoteId: "q-1",
        completedAt: new Date("2026-08-01T18:00:00Z"),
        paymentDueDate: new Date("2026-08-20T18:00:00Z"),
        concepts: "Servicio mayor de frenos",
        vehicleLabel: "Kenworth T680",
        totalCents: 20000,
        paidCents: 0,
        paidCentsAtCutoff: 0,
        remainingCents: 20000,
        paymentState: {
          label: "Vencida",
          balanceCents: 20000,
          variant: "danger",
        },
        previewQuote: {
          id: "q-1",
          number: "COT-001",
          title: "Servicio mayor de frenos",
          description: null,
          vehicleSnapshot: null,
          subtotalCents: 20000,
          discountCents: 0,
          taxCents: 0,
          totalCents: 20000,
          paidCents: 0,
          remainingCents: 20000,
          validUntil: new Date("2026-08-30T18:00:00Z"),
          customer: { name: "Transportes del Norte S.A." },
          vehicle: null,
          workOrder: { id: "wo-1", status: "COMPLETED" },
          items: [],
          sections: [],
        },
      },
    ],
    business: {
      name: "SEBASAM",
      fullName: "Servicio Básico a Suspensiones y Aire y Muelles",
      address: "Calle Taller 100",
      contactPhone: "5550001122",
      contactWhatsapp: "5550001133",
      bankAccounts: [],
    },
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("charges and prints a sale note by its own id, without offering customer credit", async () => {
    const user = userEvent.setup();
    const recordPaymentAction = vi.fn();
    const recordSalePaymentAction = vi.fn().mockResolvedValue({ payment: { amountCents: 100 }, paidCents: 100, remainingCents: 19900 });
    render(
      <CustomerStatementView
        statement={{ ...baseStatement, notes: [{ ...baseStatement.notes[0], id: "note-1", workOrderId: null, payableNoteId: "note-1" }] }}
        recordPaymentAction={recordPaymentAction}
        recordSalePaymentAction={recordSalePaymentAction}
      />,
    );

    expect(screen.queryByRole("button", { name: /aplicar saldo a favor a nota/i })).not.toBeInTheDocument();
    await user.click(screen.getAllByRole("button", { name: "Imprimir nota OT-001" })[0]);
    expect(printDocumentUrl).toHaveBeenCalled();
    expect(printDocumentUrl.mock.calls[0][0]).toContain("/admin/notas/note-1/print");
    await user.click(screen.getAllByRole("button", { name: /registrar abono para ot-001/i })[0]);
    await user.type(screen.getByRole("textbox", { name: /monto recibido/i }), "1");
    await user.click(screen.getByRole("button", { name: "Registrar pago" }));

    await waitFor(() => expect(recordSalePaymentAction).toHaveBeenCalled());
    expect(recordSalePaymentAction.mock.calls[0][0]).toBe("note-1");
    expect(recordPaymentAction).not.toHaveBeenCalled();
  });

  it("renders customer details, financial cards, and table of notes", () => {
    render(<CustomerStatementView statement={baseStatement} />);

    expect(screen.getByRole("heading", { name: "Transportes del Norte S.A." })).toBeInTheDocument();
    expect(within(screen.getByTestId("customer-statement-print")).getByText("Transportes del Norte S.A.")).toBeInTheDocument();
    expect(screen.getAllByText(/RFC: TDN010101ABC/i)[0]).toBeInTheDocument();
    expect(screen.getAllByText("OT-001")).toHaveLength(3);
    expect(screen.getAllByText("Servicio mayor de frenos")).toHaveLength(3);
    expect(screen.getAllByText("Kenworth T680")).toHaveLength(3);
  });

  it("renders available credit banner and apply credit button when credit is available", () => {
    render(<CustomerStatementView statement={baseStatement} />);

    // Credit banner is present
    const banner = screen.getByTestId("customer-available-credit-banner");
    expect(banner).toBeInTheDocument();
    expect(banner).toHaveTextContent("$150.00");

    // "Aplicar saldo" button is rendered for the pending note
    const applyButtons = screen.getAllByRole("button", { name: /aplicar saldo a favor a nota ot-001/i });
    expect(applyButtons).toHaveLength(2);
  });

  it("does not render credit banner or apply credit button when availableCreditCents is 0", () => {
    const noCreditStatement = {
      ...baseStatement,
      availableCreditCents: 0,
    };

    render(<CustomerStatementView statement={noCreditStatement} />);

    expect(screen.queryByTestId("customer-available-credit-banner")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /aplicar saldo a favor a nota ot-001/i })).not.toBeInTheDocument();
  });

  it("opens note preview dialog when clicking a note row", async () => {
    const user = userEvent.setup();
    render(<CustomerStatementView statement={baseStatement} />);

    await user.click(screen.getByTestId("statement-note-OT-001"));

    // Dialog preview header should appear
    expect(screen.getByRole("heading", { name: /cotización cot-001/i })).toBeInTheDocument();
  });

  it("offers direct payment registration for an overdue note and keeps the action separate from credit", () => {
    render(<CustomerStatementView statement={baseStatement} recordPaymentAction={vi.fn()} />);

    expect(screen.getAllByRole("button", { name: /registrar abono para ot-001/i })).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: /aplicar saldo a favor a nota ot-001/i })).toHaveLength(2);
  });

  it("hides direct payment registration for settled notes or without an authorized action", () => {
    const paidStatement: CustomerDetailedStatement = {
      ...baseStatement,
      notes: [
        {
          ...baseStatement.notes[0],
          number: "OT-PAID",
          remainingCents: 0,
          paymentState: { label: "Pagada", balanceCents: 0, variant: "success" },
        },
      ],
    };

    const { rerender } = render(<CustomerStatementView statement={baseStatement} />);
    expect(screen.queryByRole("button", { name: /registrar abono/i })).not.toBeInTheDocument();

    rerender(<CustomerStatementView statement={paidStatement} recordPaymentAction={vi.fn()} />);
    expect(screen.queryByRole("button", { name: /registrar abono/i })).not.toBeInTheDocument();
  });

  it("submits a direct abono for its work order without opening the row preview", async () => {
    const user = userEvent.setup();
    const recordPaymentAction = vi.fn().mockResolvedValue({
      payment: { amountCents: 1250 },
      paidCents: 1250,
      remainingCents: 18750,
    });
    render(<CustomerStatementView statement={baseStatement} recordPaymentAction={recordPaymentAction} />);

    await user.click(screen.getAllByRole("button", { name: /registrar abono para ot-001/i })[0]);
    expect(screen.queryByRole("heading", { name: /cotización cot-001/i })).not.toBeInTheDocument();
    await user.selectOptions(screen.getByRole("combobox", { name: "Tipo de pago" }), "TRANSFER");
    await user.type(screen.getByRole("textbox", { name: /monto recibido/i }), "12.50");
    await user.click(screen.getByRole("button", { name: "Registrar pago" }));

    await waitFor(() =>
      expect(recordPaymentAction).toHaveBeenCalledWith("wo-1", "12.50", expect.any(String), "TRANSFER"),
    );
  });

  it("lets the person choose which invoice a direct abono is for", async () => {
    const user = userEvent.setup();
    const recordPaymentAction = vi.fn().mockResolvedValue({ payment: { amountCents: 5000 }, paidCents: 6250, remainingCents: 13750 });
    const statement = { ...baseStatement, notes: baseStatement.notes.map((note, index) => (index === 0 ? { ...note, payableNoteId: "pn-1" } : note)) };
    const invoicings = [
      {
        payableNoteId: "pn-1",
        noteTotalCents: 20000,
        hasTax: true,
        requiresInvoice: true,
        invoicedCents: 5000,
        toInvoice: false,
        warnings: [],
        invoices: [
          { id: "inv-1", uuid: "U1", series: "A", folio: "10", issuedAt: new Date("2026-11-01T00:00:00Z"), linkCents: 5000, totalCents: 5000, withheldCents: 0, cancelledAt: null, paymentMethod: "PUE" as const, hasPdf: false, coveredCents: 0, pendingCents: 5000, status: "PENDING" as const },
        ],
      },
    ];
    render(<CustomerStatementView statement={statement} recordPaymentAction={recordPaymentAction} invoicings={invoicings} />);

    await user.click(screen.getAllByRole("button", { name: /registrar abono para ot-001/i })[0]);
    await user.selectOptions(screen.getByRole("combobox", { name: "Aplicar a" }), "inv-1");
    await user.click(screen.getByRole("button", { name: "Registrar pago" }));

    await waitFor(() => expect(recordPaymentAction).toHaveBeenCalledWith("wo-1", "50.00", expect.any(String), "CASH", "inv-1"));
  });

  it("filters selected notes by mutually exclusive status and shows matching counts", async () => {
    const user = userEvent.setup();
    const baseNote = baseStatement.notes[0];
    const statusStatement: CustomerDetailedStatement = {
      ...baseStatement,
      view: "history",
      notes: [
        {
          ...baseNote,
          id: "wo-paid",
          number: "OT-PAID",
          totalCents: 10000,
          paidCents: 10000,
          paidCentsAtCutoff: 10000,
          remainingCents: 0,
          paymentState: { label: "Pagada", balanceCents: 0, variant: "success" },
        },
        {
          ...baseNote,
          id: "wo-partial",
          number: "OT-PARTIAL",
          totalCents: 20000,
          paidCents: 5000,
          paidCentsAtCutoff: 5000,
          remainingCents: 15000,
          paymentState: { label: "Pago parcial", balanceCents: 15000, variant: "warning" },
        },
        {
          ...baseNote,
          id: "wo-overdue",
          number: "OT-OVERDUE",
          totalCents: 30000,
          paidCents: 10000,
          paidCentsAtCutoff: 10000,
          remainingCents: 20000,
          paymentState: { label: "Vencida", balanceCents: 20000, variant: "danger" },
        },
        {
          ...baseNote,
          id: "wo-unpaid",
          number: "OT-UNPAID",
          totalCents: 40000,
          paidCents: 0,
          paidCentsAtCutoff: 0,
          remainingCents: 40000,
          paymentState: { label: "Sin pago", balanceCents: 40000, variant: "warning" },
        },
      ],
    };

    render(<CustomerStatementView statement={statusStatement} />);

    const filterGroup = screen.getByRole("group", { name: "Filtrar notas por estado" });
    expect(within(filterGroup).getByRole("button", { name: "Todas (4)" })).toHaveAttribute("aria-pressed", "true");
    expect(within(filterGroup).getByRole("button", { name: "Pendientes (2)" })).toBeInTheDocument();
    expect(within(filterGroup).getByRole("button", { name: "Vencidas (1)" })).toBeInTheDocument();
    expect(within(filterGroup).getByRole("button", { name: "Pagadas (1)" })).toBeInTheDocument();

    await user.click(within(filterGroup).getByRole("button", { name: "Pendientes (2)" }));
    expect(screen.getByTestId("statement-note-OT-PARTIAL")).toBeInTheDocument();
    expect(screen.getByTestId("statement-note-OT-UNPAID")).toBeInTheDocument();
    expect(screen.queryByTestId("statement-note-OT-OVERDUE")).not.toBeInTheDocument();
    expect(screen.queryByTestId("statement-note-OT-PAID")).not.toBeInTheDocument();

    await user.click(within(filterGroup).getByRole("button", { name: "Vencidas (1)" }));
    expect(screen.getByTestId("statement-note-OT-OVERDUE")).toBeInTheDocument();
    expect(screen.queryByTestId("statement-note-OT-PARTIAL")).not.toBeInTheDocument();

    await user.click(within(filterGroup).getByRole("button", { name: "Pagadas (1)" }));
    expect(screen.getByTestId("statement-note-OT-PAID")).toBeInTheDocument();
    expect(screen.queryByTestId("statement-note-OT-UNPAID")).not.toBeInTheDocument();
  });

  it("places each note folio and its status badge in the same first cell", () => {
    render(<CustomerStatementView statement={baseStatement} />);

    const firstCell = within(screen.getByTestId("statement-note-OT-001")).getByTestId("statement-note-primary");
    expect(firstCell).not.toBeNull();
    expect(within(firstCell).getByText("OT-001")).toBeInTheDocument();
    expect(within(firstCell).getByText("Vencida")).toBeInTheDocument();
  });

  it("bounds long folios and wraps long status badges inside the first cell", () => {
    const longFolio = `OT-${"1234567890".repeat(5)}`;
    const longStatus =
      "Vencida con una descripción de estado excepcionalmente extensa" as CustomerDetailedStatement["notes"][number]["paymentState"]["label"];
    const longStatement: CustomerDetailedStatement = {
      ...baseStatement,
      notes: [
        {
          ...baseStatement.notes[0],
          number: longFolio,
          paymentState: { label: longStatus, balanceCents: 20000, variant: "danger" },
        },
      ],
    };
    render(<CustomerStatementView statement={longStatement} />);

    const row = screen.getByTestId("statement-note-primary").closest('[role="row"]') as HTMLElement;
    const firstCell = within(row).getByTestId("statement-note-primary");
    expect(within(firstCell).getByText(longFolio)).toHaveClass("truncate");
    expect(within(firstCell).getByText(longFolio)).toHaveAttribute("title", longFolio);
    expect(within(firstCell).getByText(longStatus)).toHaveClass("whitespace-normal");
    expect(firstCell).toHaveClass("min-w-0");
  });

  it("bounds long folios and wraps long status badges inside mobile note cards", () => {
    const longFolio = `OT-${"1234567890".repeat(5)}`;
    const longStatus =
      "Vencida con una descripción de estado excepcionalmente extensa" as CustomerDetailedStatement["notes"][number]["paymentState"]["label"];
    const longStatement: CustomerDetailedStatement = {
      ...baseStatement,
      notes: [
        {
          ...baseStatement.notes[0],
          number: longFolio,
          paymentState: { label: longStatus, balanceCents: 20000, variant: "danger" },
        },
      ],
    };
    render(<CustomerStatementView statement={longStatement} />);

    const mobileCard = screen.getByTestId(`statement-note-mobile-${longFolio}`);
    const folio = within(mobileCard).getByText(longFolio);
    expect(folio).toHaveClass("min-w-0", "truncate");
    expect(folio).toHaveAttribute("title", longFolio);

    const status = within(mobileCard).getByText(longStatus);
    expect(status).toHaveClass("max-w-[60%]", "whitespace-normal", "break-words");
  });

  it("uses a concise readable payment-summary heading without losing its arithmetic labels", () => {
    render(<CustomerStatementView statement={baseStatement} />);

    const headings = screen.getAllByRole("columnheader");
    expect(headings.map((heading) => heading.textContent?.trim())).toContain("Total − Abonado = Saldo");
  });

  it("groups issue and due dates together with an arrow in the next cell", () => {
    render(<CustomerStatementView statement={baseStatement} />);

    const row = screen.getByTestId("statement-note-OT-001");
    const dateCell = within(row).getByTestId("statement-note-dates");
    expect(dateCell).toHaveAttribute("data-testid", "statement-note-dates");
    expect(dateCell).toHaveTextContent("1 de agosto de 2026");
    expect(dateCell).toHaveTextContent("→");
    expect(dateCell).toHaveTextContent("20 de agosto de 2026");
  });

  it("groups total, paid, and emphasized balance as an arithmetic block", () => {
    render(<CustomerStatementView statement={baseStatement} />);

    const row = screen.getByTestId("statement-note-OT-001");
    const amounts = within(row).getByTestId("statement-note-amounts");
    expect(amounts.textContent).toMatch(/Importe.*−.*Abonado.*=.*Saldo/);
    expect(amounts).toHaveTextContent("$200.00");
    expect(amounts).toHaveTextContent("$0.00");
    expect(amounts.lastElementChild).toHaveClass("text-right");
  });

  it("does not render a separate status column", () => {
    const { container } = render(<CustomerStatementView statement={baseStatement} />);

    const table = container.querySelector('[role="table"][aria-label="Notas del estado de cuenta"]');
    expect(table).not.toBeNull();
    const headers = Array.from(table!.querySelectorAll('[role="columnheader"]'), (header) => header.textContent?.trim());
    expect(headers).not.toContain("Estado");
  });

  it("does not render WhatsApp copy button and keeps Imprimir / PDF button accessible", () => {
    render(<CustomerStatementView statement={baseStatement} />);

    expect(screen.queryByRole("button", { name: /whatsapp/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /copiar/i })).not.toBeInTheDocument();

    const printButton = screen.getByRole("button", { name: /imprimir estado de cuenta/i });
    expect(printButton).toBeInTheDocument();
    expect(printButton).toHaveClass("relative");
  });

  it("prints one row per note with folio, dates, vehicle, amounts and the full status", () => {
    render(<CustomerStatementView statement={baseStatement} />);

    const printProjection = screen.getByTestId("customer-statement-print");
    expect(printProjection).toHaveClass("hidden", "print:block");
    for (const heading of ["Folio", "Emitida / Vence", "Concepto y vehículo", "Total", "Abonado", "Saldo", "Estado"]) {
      expect(within(printProjection).getByText(heading)).toBeInTheDocument();
    }
    expect(within(printProjection).getByText("OT-001")).toBeInTheDocument();
    expect(within(printProjection).getByText("Servicio mayor de frenos")).toBeInTheDocument();
    expect(within(printProjection).getByText("Kenworth T680")).toBeInTheDocument();
    expect(within(printProjection).getByText("1 de agosto de 2026")).toBeInTheDocument();
    expect(within(printProjection).getByText("20 de agosto de 2026")).toBeInTheDocument();
    expect(within(printProjection).getByText("Vencida")).toBeInTheDocument();
    expect(within(printProjection).getByText("Total de notas")).toBeInTheDocument();
    expect(within(printProjection).getByText("Abonado al 15 de agosto de 2026")).toBeInTheDocument();
    expect(within(printProjection).getByText("Saldo restante")).toBeInTheDocument();
  });

  it.each([
    ["Pagada", "Pagada"],
    ["Vencida", "Vencida"],
    ["Pago parcial", "Pendiente"],
    ["Sin pago", "Pendiente"],
    ["Sin fecha de vencimiento", "Pendiente"],
    ["Plazo pactado", "Pendiente"],
    ["Pend. autorización", "Pendiente"],
  ] as const)("shows the internal state %s to the customer as %s", (internal, shown) => {
    render(
      <CustomerStatementView
        statement={{
          ...baseStatement,
          notes: [{ ...baseStatement.notes[0], paymentState: { label: internal, balanceCents: 20000, variant: "default" } }],
        }}
      />,
    );

    const print = within(screen.getByTestId("customer-statement-print"));
    expect(print.getByText(shown)).toBeInTheDocument();
    if (internal !== shown) expect(print.queryByText(internal)).not.toBeInTheDocument();
  });

  it("prints the period summary", () => {
    render(
      <CustomerStatementView
        statement={{
          ...baseStatement,
          view: "history",
          summary: { initialBalanceCents: 10000, periodChargesCents: 20000, periodPaymentsCents: 5000, finalBalanceCents: 25000, overdueBalanceCents: 0 },
        }}
      />,
    );

    const summary = within(within(screen.getByTestId("customer-statement-print")).getByTestId("customer-statement-summary"));
    expect(summary.getByText("Saldo inicial")).toBeInTheDocument();
    expect(summary.getByText("$100.00")).toBeInTheDocument();
    expect(summary.getByText("+$200.00")).toBeInTheDocument();
    expect(summary.getByText("-$50.00")).toBeInTheDocument();
    expect(summary.getByText("$250.00")).toBeInTheDocument();
  });

  it("shows only the customer name in the document, not tax or contact data", () => {
    render(
      <CustomerStatementView
        statement={{ ...baseStatement, customer: { ...baseStatement.customer, phone: "5551234567", address: "Av. Industria 5" } }}
      />,
    );

    const print = screen.getByTestId("customer-statement-print");
    expect(print).toHaveTextContent("Transportes del Norte S.A.");
    for (const hidden of ["RFC", "TDN010101ABC", "Razón social", "5551234567", "Av. Industria 5", "contacto@tdn.com"]) {
      expect(print).not.toHaveTextContent(hidden);
    }
  });

  it("uses the shared document header, the same one notes and quotes print", () => {
    render(<CustomerStatementView statement={baseStatement} />);

    const print = within(screen.getByTestId("customer-statement-print"));
    expect(print.getByRole("banner")).toHaveTextContent("Estado de cuenta");
    expect(print.getByRole("banner")).toHaveTextContent("Cartera pendiente");
  });

  it("prints the shared document header and the payment accounts", () => {
    render(
      <CustomerStatementView
        statement={{
          ...baseStatement,
          business: {
            ...baseStatement.business,
            bankAccounts: [
              { id: 1, accountHolder: "SEBASAM", bankName: "Santander", accountNumber: "65500012345", clabe: "014180655000123456", isForInvoicing: false, isPubliclyShareable: false, publicToken: "t", sortOrder: 0 },
            ],
          },
        }}
      />,
    );

    const printProjection = screen.getByTestId("customer-statement-print");
    expect(within(printProjection).getByText("Estado de cuenta")).toBeInTheDocument();
    expect(within(printProjection).getByAltText(/^Logo de /)).toBeInTheDocument();
    expect(within(printProjection).getByTestId("bank-data-print")).toHaveTextContent("0141 8065 5000 1234 56");
  });

  it("distinguishes overdue from paid notes in the print projection and reconciles balances at the cutoff", () => {
    const partiallyPaidStatement: CustomerDetailedStatement = {
      ...baseStatement,
      notes: [
        {
          ...baseStatement.notes[0],
          paidCents: 5000,
          paidCentsAtCutoff: 5000,
          remainingCents: 15000,
          paymentState: { label: "Vencida", balanceCents: 15000, variant: "danger" },
        },
        {
          ...baseStatement.notes[0],
          id: "wo-paid",
          number: "OT-002",
          concepts: "Servicio pagado",
          totalCents: 30000,
          paidCents: 30000,
          paidCentsAtCutoff: 30000,
          remainingCents: 0,
          paymentState: { label: "Pagada", balanceCents: 0, variant: "success" },
        },
      ],
    };

    render(<CustomerStatementView statement={partiallyPaidStatement} />);

    const printProjection = screen.getByTestId("customer-statement-print");
    expect(within(printProjection).getByText("Vencida")).toBeInTheDocument();
    expect(within(printProjection).getByText("Pagada")).toBeInTheDocument();
    expect(within(printProjection).getByText("$500.00")).toBeInTheDocument();
    expect(within(printProjection).getByText("$350.00")).toBeInTheDocument();
    expect(within(printProjection).getAllByText("$150.00").length).toBeGreaterThan(0);
  });

  it("prints dated abono activity and available credit separately from note balances", () => {
    const statementWithActivity: CustomerDetailedStatement = {
      ...baseStatement,
      availableCreditAtCutoffCents: 70000,
      paymentActivity: [
        { type: "credit", date: new Date("2026-08-05T17:00:00Z"), availableCents: 40000 },
        { type: "application", date: new Date("2026-08-05T18:00:00Z"), amountCents: 40000, noteNumber: "OT-001" },
        { type: "application", date: new Date("2026-08-10T18:00:00Z"), amountCents: 20000, noteNumber: "OT-002" },
        { type: "credit", date: new Date("2026-08-14T10:00:00Z"), availableCents: 30000 },
      ],
    };

    render(<CustomerStatementView statement={statementWithActivity} />);

    const printProjection = screen.getByTestId("customer-statement-print");
    const history = within(printProjection).getByTestId("customer-statement-payment-history");
    const entries = Array.from(history.querySelectorAll("[data-testid='customer-statement-payment-event']"));
    expect(entries).toHaveLength(4);
    expect(entries[0]).toHaveTextContent("5 de agosto de 2026");
    expect(entries[0]).toHaveTextContent("Saldo a favor generado");
    expect(entries[0]).toHaveTextContent("$400.00");
    expect(entries[1]).toHaveTextContent("Abono aplicado · Nota OT-001");
    expect(entries[1]).toHaveTextContent("$400.00");
    expect(entries[2]).toHaveTextContent("Abono aplicado · Nota OT-002");
    expect(entries[3]).toHaveTextContent("Saldo a favor generado");
    expect(within(printProjection).getByText(/Saldo a favor disponible al 15 de agosto de 2026:/)).toBeInTheDocument();
    expect(within(printProjection).getByText(/: \$700\.00/)).toBeInTheDocument();
    expect(within(printProjection).queryByText(/payment-id|application-id/i)).not.toBeInTheDocument();
  });

  it("renders mobile note cards with labelled amounts and a horizontally scrollable desktop row", () => {
    const { container } = render(<CustomerStatementView statement={baseStatement} />);

    const mobileList = container.querySelector('[data-testid="statement-note-mobile-list"]');
    expect(mobileList).toHaveClass("md:hidden");
    const mobileCard = container.querySelector('[data-testid="statement-note-mobile-OT-001"]');
    expect(mobileCard).toHaveClass("rounded-[var(--radius-lg)]", "shadow-[var(--shadow-card)]");
    const mobile = within(mobileCard as HTMLElement);
    expect(mobile.getByText("OT-001")).toHaveClass("truncate");
    expect(mobile.getByText("OT-001")).toHaveAttribute("title", "OT-001");
    expect(mobile.getByText("Vencida")).toBeInTheDocument();
    expect(mobile.getByText("Emitida")).toBeInTheDocument();
    expect(mobile.getByText("1 de agosto de 2026")).toBeInTheDocument();
    expect(mobile.getByText("Vence")).toBeInTheDocument();
    expect(mobile.getByText("20 de agosto de 2026")).toBeInTheDocument();
    expect(mobile.getByText("Conceptos")).toBeInTheDocument();
    expect(mobile.getByText("Vehículo")).toBeInTheDocument();
    expect(mobile.getByText("Total")).toBeInTheDocument();
    expect(mobile.getByText("Abonado")).toBeInTheDocument();
    expect(mobile.getByText("Saldo")).toBeInTheDocument();
    expect(mobileCard).toHaveTextContent("$200.00");
    expect(mobileCard).toHaveTextContent("$0.00");
    expect(mobileCard?.textContent).not.toMatch(/Importe.*−.*Abonado.*=/);
    expect(mobile.getByRole("button", { name: /aplicar saldo a favor a nota ot-001/i })).toBeInTheDocument();
    expect(mobile.getByRole("button", { name: "Imprimir nota OT-001" })).toBeInTheDocument();

    const desktopList = container.querySelector('[data-testid="statement-note-desktop-list"]');
    expect(desktopList).toHaveClass("hidden", "overflow-x-auto", "md:block");
    expect(desktopList?.querySelector('[role="table"]')).toHaveClass("min-w-[64rem]");
    const row = container.querySelector('[data-testid="statement-note-OT-001"]');
    expect(row).toHaveClass("min-w-[64rem]");
    expect(row?.querySelectorAll('[role="cell"]')).toHaveLength(5);
  });

  it("switches between Pendientes and Por periodo with a full-width segmented control", async () => {
    const user = userEvent.setup();
    render(<CustomerStatementView statement={baseStatement} />);

    const views = screen.getByRole("group", { name: "Vista del estado de cuenta" });
    expect(within(views).getByRole("button", { name: "Pendientes" })).toHaveAttribute("aria-pressed", "true");

    await user.click(within(views).getByRole("button", { name: "Por periodo" }));

    expect(pushMock).toHaveBeenCalledWith(
      "/admin/customers/cust-1/estado-de-cuenta?view=history&anchor=2026-08-01",
      { scroll: false },
    );
  });

  it("moves through periods with PeriodNavigator, using Monday to Sunday weeks", async () => {
    const user = userEvent.setup();
    const weekStatement: CustomerDetailedStatement = {
      ...baseStatement,
      view: "history",
      period: "week",
      anchor: "2026-08-10",
      rangeLabel: "10–16 de agosto de 2026",
    };
    render(<CustomerStatementView statement={weekStatement} />);

    expect(screen.getByRole("heading", { name: "10–16 de agosto de 2026" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Periodo siguiente" }));

    expect(pushMock).toHaveBeenCalledWith(
      "/admin/customers/cust-1/estado-de-cuenta?view=history&period=week&anchor=2026-08-17",
      { scroll: false },
    );
  });

  it("shows the statement figures as tinted tiles without colored borders", () => {
    const { container } = render(<CustomerStatementView statement={baseStatement} />);

    expect(screen.getAllByText("Total facturado").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Saldo vencido").length).toBeGreaterThan(0);
    expect(container.querySelector(".border-l-4")).toBeNull();
  });

  it("shows each transfer account's CLABE masked, and copies the full number", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(
      <CustomerStatementView
        statement={{
          ...baseStatement,
          business: {
            ...baseStatement.business,
            bankAccounts: [
              {
                id: 1,
                accountHolder: "SEBASAM",
                bankName: "Santander",
                accountNumber: "65500012345",
                clabe: "014180655000123456",
                isForInvoicing: true,
                isPubliclyShareable: false,
                publicToken: "token-1",
                sortOrder: 0,
              },
            ],
          },
        }}
      />,
    );

    expect(screen.getByRole("heading", { name: "Cuentas para transferencia" })).toBeInTheDocument();
    expect(screen.getAllByText("Santander")).toHaveLength(2);
    expect(screen.getByText("•••• •••• •••• 3456")).toBeInTheDocument();
    expect(screen.queryByText("014180655000123456")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Copiar CLABE de Santander" }));

    expect(writeText).toHaveBeenCalledWith("014180655000123456");
  });
});
