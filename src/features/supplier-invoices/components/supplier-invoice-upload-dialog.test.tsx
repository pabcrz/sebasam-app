import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import { SupplierInvoiceUploadDialog } from "./supplier-invoice-upload-dialog";

const preview = {
  cfdi: { uuid: "3FA85F64-5717-4562-B3FC-2C963F66AFA6", series: "F", folio: "88", issuedAt: "2026-11-30T16:15:00.000Z", totalCents: 1160000, paymentMethod: "PPD" },
  supplierName: "Refacciones",
  knownCategory: "PARTS_PURCHASE",
  paidCents: 0,
  warnings: [] as string[],
};

const fetchMock = vi.fn();
const answer = (body: object, ok = true) => ({ ok, json: async () => body });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockImplementation(async (_url: string, init: { body: FormData }) =>
    answer(init.body.get("confirm") ? { invoiceId: "inv1" } : { preview }),
  );
});

async function review(user: ReturnType<typeof userEvent.setup>) {
  render(<SupplierInvoiceUploadDialog />);
  await user.click(screen.getByRole("button", { name: "Subir factura" }));
  await user.upload(screen.getByLabelText("Archivo XML"), new File(["<xml/>"], "f.xml", { type: "text/xml" }));
  await user.click(screen.getByRole("button", { name: "Revisar factura" }));
  await screen.findByText("Refacciones");
}

const sent = (call: number) => fetchMock.mock.calls[call][1].body as FormData;

describe("SupplierInvoiceUploadDialog", () => {
  it("reviews first and then confirms without payment fields", async () => {
    const user = userEvent.setup();
    await review(user);
    expect(screen.getByText("F-88")).toBeInTheDocument();
    expect(screen.getByText("$11,600.00")).toBeInTheDocument();
    expect(sent(0).get("confirm")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Confirmar factura" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(fetchMock.mock.calls[1][0]).toBe("/admin/facturas/proveedores/subir");
    expect(sent(1).get("confirm")).toBe("1");
    expect(sent(1).get("paid")).toBeNull();
    expect(sent(1).get("amount")).toBeNull();
  });

  it("sends the payment with the invoice total by default when already paid", async () => {
    const user = userEvent.setup();
    await review(user);
    await user.click(screen.getByRole("checkbox", { name: "Ya la pagué" }));
    expect(screen.getByLabelText("Monto pagado")).toHaveValue("11600.00");
    expect(screen.getByRole("combobox", { name: "Categoría" })).toHaveTextContent("Refacciones compradas");
    await user.click(screen.getByRole("button", { name: "Confirmar factura" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(sent(1).get("paid")).toBe("1");
    expect(sent(1).get("amount")).toBe("11600.00");
    expect(sent(1).get("spentAt")).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("requires a category when the supplier has none", async () => {
    fetchMock.mockImplementation(async () => answer({ preview: { ...preview, knownCategory: null } }));
    const user = userEvent.setup();
    await review(user);
    await user.click(screen.getByRole("checkbox", { name: "Ya la pagué" }));
    expect(screen.getByRole("combobox", { name: "Categoría" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirmar factura" })).toBeDisabled();
  });

  it("defaults the payment to what is left of a reactivated invoice", async () => {
    fetchMock.mockImplementation(async () => answer({ preview: { ...preview, paidCents: 400000 } }));
    const user = userEvent.setup();
    await review(user);
    await user.click(screen.getByRole("checkbox", { name: "Ya la pagué" }));
    expect(screen.getByLabelText("Monto pagado")).toHaveValue("7600.00");
  });

  it("does not offer to pay an invoice that is already paid", async () => {
    fetchMock.mockImplementation(async () => answer({ preview: { ...preview, paidCents: 1160000 } }));
    const user = userEvent.setup();
    await review(user);
    expect(screen.queryByRole("checkbox", { name: "Ya la pagué" })).not.toBeInTheDocument();
  });

  it("shows the server's message", async () => {
    fetchMock.mockResolvedValue(answer({ error: "Esta factura ya está registrada." }, false));
    const user = userEvent.setup();
    render(<SupplierInvoiceUploadDialog />);
    await user.click(screen.getByRole("button", { name: "Subir factura" }));
    await user.upload(screen.getByLabelText("Archivo XML"), new File(["<xml/>"], "f.xml", { type: "text/xml" }));
    await user.click(screen.getByRole("button", { name: "Revisar factura" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Esta factura ya está registrada.");
  });
});
