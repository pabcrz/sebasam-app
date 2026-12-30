// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireExpenseRole, findUnique, invoiceFileUrl } = vi.hoisted(() => ({
  requireExpenseRole: vi.fn(),
  findUnique: vi.fn(),
  invoiceFileUrl: vi.fn(),
}));

vi.mock("@/lib/auth/session", () => ({ requireExpenseRole }));
vi.mock("@/lib/prisma", () => ({ prisma: { supplierInvoice: { findUnique } } }));
vi.mock("@/features/invoices/storage", () => ({ invoiceFileUrl }));

import { GET } from "./route";

const get = (kind: string) => GET(new Request("http://localhost/x"), { params: Promise.resolve({ invoiceId: "inv1", kind }) });

beforeEach(() => {
  vi.clearAllMocks();
  requireExpenseRole.mockResolvedValue({});
  findUnique.mockResolvedValue({ xmlPath: "a.xml", pdfPath: null });
  invoiceFileUrl.mockResolvedValue("https://files.test/signed");
});

describe("GET /admin/facturas/proveedores/{id}/{kind}", () => {
  it("redirects to a signed link from the supplier bucket", async () => {
    const response = await get("xml");
    expect(response.headers.get("location")).toBe("https://files.test/signed");
    expect(invoiceFileUrl).toHaveBeenCalledWith("a.xml", "supplier-invoices");
  });

  it("returns 404 for a missing PDF or another kind", async () => {
    expect((await get("pdf")).status).toBe(404);
    expect((await get("exe")).status).toBe(404);
  });

  it("returns 403 without the expense role", async () => {
    requireExpenseRole.mockRejectedValue(new Error("no"));
    expect((await get("xml")).status).toBe(403);
    expect(findUnique).not.toHaveBeenCalled();
  });
});
