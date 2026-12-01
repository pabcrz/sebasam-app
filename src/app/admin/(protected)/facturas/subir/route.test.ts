// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireOperationalRole, previewInvoice, registerInvoice, InvoiceError } = vi.hoisted(() => ({
  requireOperationalRole: vi.fn(),
  previewInvoice: vi.fn(),
  registerInvoice: vi.fn(),
  InvoiceError: class InvoiceError extends Error {},
}));

vi.mock("@/lib/auth/session", () => ({ requireOperationalRole }));
vi.mock("@/features/invoices/domain", () => ({ previewInvoice, registerInvoice, InvoiceError }));

import { CfdiError } from "@/features/invoices/cfdi";
import { POST } from "./route";

function request(fields: Record<string, string | File>) {
  const body = new FormData();
  for (const [key, value] of Object.entries(fields)) body.set(key, value);
  return new Request("http://localhost/admin/facturas/subir", { method: "POST", body });
}

const xmlFile = () => new File(["<xml/>"], "f.xml", { type: "text/xml" });
const pdfFile = (content = "%PDF-1.7 body") => new File([content], "f.pdf", { type: "application/pdf" });

beforeEach(() => {
  vi.clearAllMocks();
  requireOperationalRole.mockResolvedValue({ profile: { id: "u1" } });
  previewInvoice.mockResolvedValue({ cfdi: { uuid: "U", issuedAt: new Date("2026-11-30T16:15:00Z") }, warnings: ["w"] });
  registerInvoice.mockResolvedValue({ invoiceId: "inv1" });
});

describe("POST /admin/facturas/subir", () => {
  it("returns 403 when the role check fails", async () => {
    requireOperationalRole.mockRejectedValue(new Error("no"));
    const response = await POST(request({ payableNoteId: "pn1", xml: xmlFile() }));
    expect(response.status).toBe(403);
    expect(previewInvoice).not.toHaveBeenCalled();
  });

  it("returns 400 without the note or without the XML", async () => {
    expect((await POST(request({ xml: xmlFile() }))).status).toBe(400);
    expect((await POST(request({ payableNoteId: "pn1" }))).status).toBe(400);
  });

  it("previews without registering when the request is not confirmed", async () => {
    const response = await POST(request({ payableNoteId: "pn1", xml: xmlFile() }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ preview: { cfdi: { uuid: "U" }, warnings: ["w"] } });
    expect(registerInvoice).not.toHaveBeenCalled();
  });

  it("registers when confirmed and passes the actor and the PDF", async () => {
    const response = await POST(request({ payableNoteId: "pn1", xml: xmlFile(), pdf: pdfFile(), confirm: "1" }));
    expect(await response.json()).toEqual({ invoiceId: "inv1" });
    expect(registerInvoice).toHaveBeenCalledWith(
      expect.objectContaining({ payableNoteId: "pn1", actorId: "u1", pdf: expect.any(Uint8Array) }),
    );
  });

  it("rejects XML and PDF that together weigh more than 4 MB", async () => {
    const big = new File([new Uint8Array(3 * 1024 * 1024)], "f.xml");
    const response = await POST(request({ payableNoteId: "pn1", xml: big, pdf: pdfFile("%PDF" + "x".repeat(1.5 * 1024 * 1024)) }));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Los archivos pesan más de 4 MB." });
  });

  it("rejects a file that is not a PDF", async () => {
    const response = await POST(request({ payableNoteId: "pn1", xml: xmlFile(), pdf: pdfFile("not a pdf") }));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "El PDF no es válido." });
  });

  it("answers domain and parser errors with 400 and their message", async () => {
    previewInvoice.mockRejectedValueOnce(new InvoiceError("Esta factura ya está registrada."));
    const first = await POST(request({ payableNoteId: "pn1", xml: xmlFile() }));
    expect([first.status, await first.json()]).toEqual([400, { error: "Esta factura ya está registrada." }]);

    previewInvoice.mockRejectedValueOnce(new CfdiError("El XML no está timbrado."));
    const second = await POST(request({ payableNoteId: "pn1", xml: xmlFile() }));
    expect([second.status, await second.json()]).toEqual([400, { error: "El XML no está timbrado." }]);
  });
});
