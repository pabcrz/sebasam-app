import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AdminShell } from "@/components/layout/admin-shell";
import { QuoteBuilderDialog } from "./quote-builder-dialog";

const refresh = vi.fn();

vi.mock("next/navigation", () => ({
  usePathname: () => "/admin/quotes",
  useRouter: () => ({ refresh, push: vi.fn() }),
}));

vi.mock("@/features/auth/actions", () => ({ logoutAdmin: vi.fn() }));

vi.mock("@/components/theme-toggle", () => ({
  ThemeToggle: ({ className }: { className?: string }) => <button type="button" className={className}>Theme</button>,
}));

vi.mock("@/components/font-scale-toggle", () => ({
  FontScaleToggle: ({ className }: { className?: string }) => <button type="button" className={className}>FontScale</button>,
}));

const customers = [{ id: "1", name: "Acme" }];

type User = ReturnType<typeof userEvent.setup>;

function renderFlow() {
  return render(<QuoteBuilderDialog customers={customers} createAction={vi.fn()} />);
}

async function openFlow(user: User) {
  await user.click(screen.getByRole("button", { name: "Nueva cotización" }));
}

async function fillClientStep(user: User) {
  await user.click(screen.getByRole("combobox", { name: "Cliente" }));
  await user.click(await screen.findByRole("option", { name: "Acme" }));
  await user.type(screen.getByRole("textbox", { name: "Placas" }), "ABC123");
  await user.type(screen.getByRole("textbox", { name: "Marca" }), "Ford");
  await user.type(screen.getByRole("textbox", { name: "Modelo" }), "Transit");
}

async function fillItemsStep(user: User) {
  await user.type(screen.getByLabelText("Descripción", { selector: "input" }), "Cambio de frenos");
  await user.type(screen.getByRole("spinbutton", { name: "Precio unitario" }), "1250");
}

describe("quote builder full-screen flow", () => {
  it("shows the four steps as a progress bar with the current step marked", async () => {
    const user = userEvent.setup();
    renderFlow();
    await openFlow(user);

    const progress = screen.getByRole("navigation", { name: "Pasos de cotización" });
    expect(within(progress).getAllByRole("button").map((button) => button.getAttribute("aria-label"))).toEqual([
      "Paso 1: Cliente y unidad",
      "Paso 2: Conceptos",
      "Paso 3: Notas",
      "Paso 4: Revisar",
    ]);
    expect(screen.getByRole("button", { name: "Paso 1: Cliente y unidad" })).toHaveAttribute("aria-current", "step");
  });

  it("places ← before the title and ✕ after it in the top bar", async () => {
    const user = userEvent.setup();
    renderFlow();
    await openFlow(user);

    const top = screen.getByTestId("multi-step-dialog-header");
    const back = within(top).getByRole("button", { name: "Paso anterior" });
    expect(back).toBeDisabled();
    const title = within(top).getByRole("heading", { name: "Nueva cotización" });
    const close = within(top).getByRole("button", { name: "Cerrar" });

    expect(back.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(title.compareDocumentPosition(close) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("uses ← as the previous-step action after the first step", async () => {
    const user = userEvent.setup();
    renderFlow();
    await openFlow(user);
    await fillClientStep(user);
    await user.click(screen.getByRole("button", { name: "Conceptos →" }));

    const top = screen.getByTestId("multi-step-dialog-header");
    await user.click(within(top).getByRole("button", { name: "Paso anterior" }));

    expect(screen.getByRole("button", { name: "Paso 1: Cliente y unidad" })).toHaveAttribute("aria-current", "step");
  });

  it("steps back through the flow on platform back before closing it", async () => {
    const user = userEvent.setup();
    renderFlow();
    await openFlow(user);
    await fillClientStep(user);
    await user.click(screen.getByRole("button", { name: "Conceptos →" }));
    expect(screen.getByRole("button", { name: "Paso 2: Conceptos" })).toHaveAttribute("aria-current", "step");

    await user.keyboard("{Escape}");
    expect(screen.getByRole("button", { name: "Paso 1: Cliente y unidad" })).toHaveAttribute("aria-current", "step");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("shows the step context and the next-step action in the bottom bar", async () => {
    const user = userEvent.setup();
    renderFlow();
    await openFlow(user);

    const footer = screen.getByTestId("multi-step-dialog-footer");
    expect(within(footer).getByText("Cliente y unidad")).toBeInTheDocument();
    expect(within(footer).getByRole("button", { name: "Conceptos →" })).toBeInTheDocument();

    await fillClientStep(user);
    await user.click(within(footer).getByRole("button", { name: "Conceptos →" }));
    expect(within(footer).getByText(/^Total/)).toBeInTheDocument();
    expect(within(footer).getByRole("button", { name: "Notas →" })).toBeInTheDocument();

    await fillItemsStep(user);
    await user.click(within(footer).getByRole("button", { name: "Notas →" }));
    expect(within(footer).getByText(/^Total/)).toBeInTheDocument();
    expect(within(footer).getByRole("button", { name: "Revisar →" })).toBeInTheDocument();

    await user.type(screen.getByRole("textbox", { name: "Descripción breve" }), "Servicio general");
    await user.click(within(footer).getByRole("button", { name: "Revisar →" }));
    expect(within(footer).getByText("Revisar")).toBeInTheDocument();
    expect(within(footer).getByRole("button", { name: "Crear cotización" })).toHaveAttribute("type", "submit");
  });

  it("asks before leaving through ✕ or ← when data was captured, and closes at once when clean", async () => {
    const user = userEvent.setup();
    renderFlow();
    await openFlow(user);

    await user.click(screen.getByRole("button", { name: "Cerrar" }));
    expect(screen.queryByRole("dialog", { name: "¿Salir de la cotización?" })).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Nueva cotización" })).not.toBeInTheDocument();

    await openFlow(user);
    await user.type(screen.getByRole("textbox", { name: "Placas" }), "A");
    await user.click(screen.getByRole("button", { name: "Cerrar" }));
    expect(screen.getByRole("dialog", { name: "¿Salir de la cotización?" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Seguir editando" }));
    expect(screen.getByRole("textbox", { name: "Placas" })).toHaveValue("A");

    await user.click(screen.getByRole("button", { name: "Cerrar" }));
    expect(screen.getByRole("dialog", { name: "¿Salir de la cotización?" })).toBeInTheDocument();
  });

  it("hides the admin bottom bar and desktop rail while the flow is open and restores them after", async () => {
    const user = userEvent.setup();
    render(
      <AdminShell displayName="Admin User" role="admin">
        <QuoteBuilderDialog customers={customers} createAction={vi.fn()} />
      </AdminShell>,
    );
    const bottomBar = () => document.querySelector('nav[aria-label="Navegación móvil"]');
    const rail = () => document.querySelector("[data-admin-rail]");

    expect(bottomBar()).toBeVisible();
    expect(rail()).not.toBeNull();

    await openFlow(user);
    expect(bottomBar()).not.toBeVisible();
    expect(rail()).toBeNull();

    await user.click(screen.getByRole("button", { name: "Cerrar" }));
    expect(bottomBar()).toBeVisible();
    expect(rail()).not.toBeNull();
  });
  it("titles the flow with the step number and name as a subtitle", async () => {
    const user = userEvent.setup();
    renderFlow();
    await openFlow(user);

    const top = screen.getByTestId("multi-step-dialog-header");
    expect(within(top).getByText("Paso 1 de 4 · Cliente y unidad")).toBeInTheDocument();

    await fillClientStep(user);
    await user.click(screen.getByRole("button", { name: "Conceptos →" }));
    expect(within(top).getByText("Paso 2 de 4 · Conceptos · Borrador guardado")).toBeInTheDocument();
  });

  it("marks the subtitle as a saved draft once the form has changes", async () => {
    const user = userEvent.setup();
    renderFlow();
    await openFlow(user);

    const top = screen.getByTestId("multi-step-dialog-header");
    expect(within(top).queryByText(/Borrador guardado/)).not.toBeInTheDocument();

    await user.type(screen.getByRole("textbox", { name: "Placas" }), "A");
    expect(within(top).getByText("Paso 1 de 4 · Cliente y unidad · Borrador guardado")).toBeInTheDocument();
  });

  it("shows the step number on the client step and the total with IVA on the items step", async () => {
    const user = userEvent.setup();
    renderFlow();
    await openFlow(user);

    const footer = screen.getByTestId("multi-step-dialog-footer");
    expect(within(footer).getByText("Paso 1 de 4")).toBeInTheDocument();

    await fillClientStep(user);
    await user.click(within(footer).getByRole("button", { name: "Conceptos →" }));
    expect(within(footer).getByText("Total con IVA")).toBeInTheDocument();
    expect(within(footer).getByTestId("quote-builder-footer-total")).toHaveClass("text-[22px]", "font-bold", "text-[var(--color-amount)]");

    await user.click(screen.getByRole("switch", { name: "Incluir IVA (16%)" }));
    expect(within(footer).getByText("Total")).toBeInTheDocument();
    expect(within(footer).queryByText("Total con IVA")).not.toBeInTheDocument();
  });

  it("uses the blue page background for the flow body", async () => {
    const user = userEvent.setup();
    renderFlow();
    await openFlow(user);

    expect(screen.getByTestId("multi-step-dialog-body")).toHaveClass("bg-[var(--background)]");
  });
});

describe("quote builder step jumping", () => {
  const bar = (name: string) => screen.getByRole("button", { name });

  async function reachPreview(user: User) {
    renderFlow();
    await openFlow(user);
    await fillClientStep(user);
    await user.click(screen.getByRole("button", { name: "Conceptos →" }));
    await fillItemsStep(user);
    await user.click(screen.getByRole("button", { name: "Notas →" }));
    await user.click(screen.getByRole("button", { name: "Revisar →" }));
  }

  it("returns to a visited step in one tap after going back to edit the unit", async () => {
    const user = userEvent.setup();
    await reachPreview(user);
    await user.click(bar("Paso 1: Cliente y unidad"));

    await user.click(bar("Paso 4: Revisar"));

    expect(bar("Paso 4: Revisar")).toHaveAttribute("aria-current", "step");
  });

  it("stops at the first skipped step that no longer validates", async () => {
    const user = userEvent.setup();
    await reachPreview(user);
    await user.click(bar("Paso 2: Conceptos"));
    await user.click(screen.getByTestId("concept-summary-0"));
    await user.clear(screen.getByLabelText("Descripción", { selector: "input" }));
    await user.click(bar("Paso 1: Cliente y unidad"));

    await user.click(bar("Paso 4: Revisar"));

    expect(bar("Paso 2: Conceptos")).toHaveAttribute("aria-current", "step");
  });

  it("does not offer steps that were never reached on a new quote", async () => {
    const user = userEvent.setup();
    renderFlow();
    await openFlow(user);

    expect(bar("Paso 4: Revisar")).toBeDisabled();
  });

  it("lets an existing quote open any step directly", async () => {
    const user = userEvent.setup();
    render(
      <QuoteBuilderDialog
        customers={customers}
        saveAction={vi.fn()}
        quoteNumber="1026-001"
        initialData={{
          customerId: "1",
          vehicle: { plate: "ABC123", brand: "Ford", model: "Transit", year: "2024" },
          title: "Servicio",
          description: "",
          taxEnabled: true,
          discountCents: 0,
          sections: [{ name: "", items: [{ type: "LABOR", description: "Frenos", quantity: "1", unitPrice: "100" }] }],
        }}
        triggerLabel="Editar"
      />,
    );
    await user.click(screen.getByRole("button", { name: "Editar" }));

    await user.click(bar("Paso 4: Revisar"));

    expect(bar("Paso 4: Revisar")).toHaveAttribute("aria-current", "step");
  });
});
