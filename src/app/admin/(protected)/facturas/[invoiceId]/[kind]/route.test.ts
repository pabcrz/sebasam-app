import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireOperationalRole, findUnique, invoiceFileUrl } = vi.hoisted(() => ({
  requireOperationalRole: vi.fn(),
  findUnique: vi.fn(),
  invoiceFileUrl: vi.fn(),
}));

vi.mock("@/lib/auth/session", () => ({ requireOperationalRole }));
vi.mock("@/lib/prisma", () => ({ prisma: { customerInvoice: { findUnique } } }));
vi.mock("@/features/invoices/storage", () => ({ invoiceFileUrl }));

import { GET } from "./route";

const call = (kind: string) => GET(new Request("http://localhost"), { params: Promise.resolve({ invoiceId: "inv1", kind }) });

beforeEach(() => {
  vi.clearAllMocks();
  requireOperationalRole.mockResolvedValue({ profile: { id: "u1" } });
  findUnique.mockResolvedValue({ xmlPath: "a.xml", pdfPath: "a.pdf" });
  invoiceFileUrl.mockResolvedValue("https://files.example/signed");
});

describe("GET /admin/facturas/[invoiceId]/[kind]", () => {
  it("redirects to a signed link for the XML and the PDF", async () => {
    const xml = await call("xml");
    expect([xml.status, xml.headers.get("location")]).toEqual([307, "https://files.example/signed"]);
    await call("pdf");
    expect(invoiceFileUrl).toHaveBeenCalledWith("a.xml");
    expect(invoiceFileUrl).toHaveBeenCalledWith("a.pdf");
  });

  it("returns 403 when the role check fails", async () => {
    requireOperationalRole.mockRejectedValue(new Error("no"));
    expect((await call("xml")).status).toBe(403);
    expect(findUnique).not.toHaveBeenCalled();
  });

  it("returns 404 for an unknown kind, a missing invoice, a missing PDF or an unsigned link", async () => {
    expect((await call("exe")).status).toBe(404);
    findUnique.mockResolvedValueOnce(null);
    expect((await call("xml")).status).toBe(404);
    findUnique.mockResolvedValueOnce({ xmlPath: "a.xml", pdfPath: null });
    expect((await call("pdf")).status).toBe(404);
    invoiceFileUrl.mockResolvedValueOnce(null);
    expect((await call("xml")).status).toBe(404);
  });
});
