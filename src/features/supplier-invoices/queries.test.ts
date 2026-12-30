import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { db, requireExpenseRole } = vi.hoisted(() => ({
  db: { supplierInvoice: { findMany: vi.fn() }, expense: { groupBy: vi.fn() } },
  requireExpenseRole: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/auth/session", () => ({ requireExpenseRole }));

import { listSupplierInvoices } from "./queries";

const day = (date: string) => new Date(`${date}T00:00:00.000Z`);

function invoice(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    uuid: `${id.toUpperCase()}-UUID`,
    series: "F",
    folio: id.replace(/\D/g, ""),
    issuedAt: day("2026-11-01"),
    dueDate: null,
    totalCents: 100000,
    pdfPath: null,
    supplierId: "s1",
    supplier: { name: "Refacciones" },
    ...overrides,
  };
}

/** Invoices stored and what the active expenses of each add up to. */
function stored(invoices: ReturnType<typeof invoice>[], paid: Record<string, number> = {}) {
  db.supplierInvoice.findMany.mockResolvedValue(invoices);
  db.expense.groupBy.mockResolvedValue(Object.entries(paid).map(([supplierInvoiceId, amountCents]) => ({ supplierInvoiceId, _sum: { amountCents } })));
}

const ids = async (status: "all" | "pending" | "partial" | "paid" | "overdue", search?: string) =>
  (await listSupplierInvoices({ status, search, page: 1 })).rows.map((row) => row.id);

beforeEach(() => {
  vi.useFakeTimers();
  // 2026-12-10 23:00 in Mexico City, already the 11th in UTC.
  vi.setSystemTime(new Date("2026-12-11T05:00:00.000Z"));
  vi.clearAllMocks();
  requireExpenseRole.mockResolvedValue({});
});
afterEach(() => vi.useRealTimers());

describe("listSupplierInvoices", () => {
  it("requires the expense role", async () => {
    requireExpenseRole.mockRejectedValue(new Error("forbidden"));
    await expect(listSupplierInvoices({ status: "all", page: 1 })).rejects.toThrow("forbidden");
    expect(db.supplierInvoice.findMany).not.toHaveBeenCalled();
  });

  it("asks only for active invoices and active expenses", async () => {
    stored([invoice("f1")]);
    await ids("all");
    expect(db.supplierInvoice.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { cancelledAt: null } }));
    expect(db.expense.groupBy).toHaveBeenCalledWith(expect.objectContaining({ where: { deletedAt: null, supplierInvoiceId: { in: ["f1"] } } }));
  });

  it("derives each status and filters by it", async () => {
    stored([invoice("f1"), invoice("f2"), invoice("f3")], { f2: 40000, f3: 150000 });
    expect(await ids("pending")).toEqual(["f1"]);
    expect(await ids("partial")).toEqual(["f2"]);
    expect(await ids("paid")).toEqual(["f3"]);
    const { rows } = await listSupplierInvoices({ status: "paid", page: 1 });
    expect(rows[0]).toMatchObject({ paidCents: 150000, pendingCents: 0, label: "F-3", supplierName: "Refacciones", hasPdf: false });
  });

  it("marks overdue by the Mexico City date", async () => {
    stored([invoice("f1", { dueDate: day("2026-12-09") }), invoice("f2", { dueDate: day("2026-12-10") })]);
    expect(await ids("overdue")).toEqual(["f1"]);
  });

  it("orders unpaid by due date before paid ones", async () => {
    stored([invoice("f1"), invoice("f2", { dueDate: day("2026-12-20") }), invoice("f3", { dueDate: day("2026-12-12") })], { f1: 100000 });
    expect(await ids("all")).toEqual(["f3", "f2", "f1"]);
  });

  it("totals what is owed per supplier over every page, largest first", async () => {
    const many = Array.from({ length: 25 }, (_, index) => invoice(`f${index + 1}`));
    stored([...many, invoice("g1", { supplierId: "s2", supplier: { name: "Tornillos" }, totalCents: 5_000_000 }), invoice("h1", { supplierId: "s3", supplier: { name: "Pagado" } })], { h1: 100000 });
    const result = await listSupplierInvoices({ status: "all", page: 2 });
    expect(result).toMatchObject({ page: 2, hasNextPage: false, pendingCents: 7_500_000 });
    expect(result.rows).toHaveLength(7);
    expect(result.bySupplier).toEqual([
      { supplierId: "s2", supplierName: "Tornillos", pendingCents: 5_000_000, invoices: 1 },
      { supplierId: "s1", supplierName: "Refacciones", pendingCents: 2_500_000, invoices: 25 },
    ]);
  });

  it("searches by supplier, folio and UUID prefix", async () => {
    stored([invoice("f1"), invoice("g2", { supplier: { name: "Tornillos" } })]);
    expect(await ids("all", "tornil")).toEqual(["g2"]);
    expect(await ids("all", "F-1")).toEqual(["f1"]);
    expect(await ids("all", "g2-uu")).toEqual(["g2"]);
  });
});
