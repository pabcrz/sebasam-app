import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import { InvoiceUploadDialog } from "./invoice-upload-dialog";

const preview = {
  cfdi: {
    uuid: "3FA85F64-5717-4562-B3FC-2C963F66AFA6",
    series: "A",
    folio: "3175",
    issuedAt: "2026-11-30T16:15:00.000Z",
    receiverRfc: "XEXX010101000",
    receiverName: "CLIENTE DE PRUEBA",
    totalCents: 1147500,
    withheldCents: 12500,
    paymentMethod: "PUE",
  },
  warnings: ["Esta nota quedará con $125.00 pendientes por retención."],
};

const fetchMock = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({ preview }) });
});

async function openAndPick(user: ReturnType<typeof userEvent.setup>, pdf = false) {
  render(<InvoiceUploadDialog payableNoteId="pn1" />);
  await user.click(screen.getByRole("button", { name: "Agregar factura" }));
  await user.upload(screen.getByLabelText("Archivo XML"), new File(["<xml/>"], "f.xml", { type: "text/xml" }));
  if (pdf) await user.upload(screen.getByLabelText("Archivo PDF (opcional)"), new File(["%PDF"], "f.pdf", { type: "application/pdf" }));
}

describe("InvoiceUploadDialog", () => {
  it("needs the XML before reviewing", async () => {
    const user = userEvent.setup();
    render(<InvoiceUploadDialog payableNoteId="pn1" />);
    await user.click(screen.getByRole("button", { name: "Agregar factura" }));
    expect(screen.getByRole("button", { name: "Revisar factura" })).toBeDisabled();
  });

  it("shows what was read and the warnings before registering, without confirming", async () => {
    const user = userEvent.setup();
    await openAndPick(user, true);
    await user.click(screen.getByRole("button", { name: "Revisar factura" }));

    expect(await screen.findByText("A-3175")).toBeInTheDocument();
    expect(screen.getByText("$11,475.00")).toBeInTheDocument();
    expect(screen.getByText("CLIENTE DE PRUEBA")).toBeInTheDocument();
    expect(screen.getByText("Esta nota quedará con $125.00 pendientes por retención.")).toBeInTheDocument();

    const body = fetchMock.mock.calls[0][1].body as FormData;
    expect(fetchMock.mock.calls[0][0]).toBe("/admin/facturas/subir");
    expect(body.get("payableNoteId")).toBe("pn1");
    expect(body.get("confirm")).toBeNull();
    expect(body.get("pdf")).toBeInstanceOf(File);
  });

  it("registers when confirmed and refreshes the page", async () => {
    const user = userEvent.setup();
    await openAndPick(user);
    await user.click(screen.getByRole("button", { name: "Revisar factura" }));
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ invoiceId: "inv1" }) });
    await user.click(await screen.findByRole("button", { name: "Confirmar factura" }));

    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect((fetchMock.mock.calls[1][1].body as FormData).get("confirm")).toBe("1");
  });

  it("shows the error the server returns and lets the person try again", async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValueOnce({ ok: false, json: async () => ({ error: "El XML no está timbrado." }) });
    await openAndPick(user);
    await user.click(screen.getByRole("button", { name: "Revisar factura" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("El XML no está timbrado.");
    expect(screen.getByRole("button", { name: "Revisar factura" })).toBeEnabled();
  });

  it("shows a generic error when the request fails", async () => {
    const user = userEvent.setup();
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    await openAndPick(user);
    await user.click(screen.getByRole("button", { name: "Revisar factura" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("No se pudo leer la factura. Intenta de nuevo.");
  });
});
