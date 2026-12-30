import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@/generated/prisma/client";
import { countActiveWorkOrders, countFilteredActiveWorkOrders, countCompletedWorkOrders, getCompletedWorkOrderById, listPaginatedActiveWorkOrders, listActiveWorkOrders, listCompletedWorkOrders } from "./queries";

vi.mock("@/lib/prisma", () => ({
  prisma: { $queryRaw: vi.fn(), payableNote: { findMany: vi.fn(), findFirst: vi.fn() }, workOrder: { findMany: vi.fn(), findFirst: vi.fn(), count: vi.fn() } },
}));

vi.mock("@/lib/auth/session", () => ({
  requireOperationalRole: vi.fn(),
}));

describe("work order operational queues", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (prisma.workOrder.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([]);
    (prisma.payableNote.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([]);
    (prisma.payableNote.findFirst as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    (prisma.$queryRaw as ReturnType<typeof vi.fn>).mockResolvedValue([]);
  });

  it("queries pending assignment, assigned and in-progress WORK only for Trabajos", async () => {
    await listActiveWorkOrders();

    expect(prisma.workOrder.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { status: { in: ["PLANNED", "ASSIGNED", "IN_PROGRESS"] }, quote: { operation: "WORK", deletedAt: null, status: { notIn: ["REJECTED", "CANCELLED", "ARCHIVED"] } } },
    }));
  });

  it("keeps the unrestricted admin work-order lookup unchanged", async () => {
    const { listWorkOrders } = await import("./queries");
    await listWorkOrders();
    expect(vi.mocked(prisma.workOrder.findMany).mock.calls[0][0]).not.toHaveProperty("where");
  });

  it("uses #760 issuance membership for completed WORK, including legacy rows without a note", async () => {
    await listCompletedWorkOrders({ start: new Date("2026-08-01"), end: new Date("2026-09-01"), payment: "all", assignee: "all", page: 1 });
    const query = vi.mocked(prisma.$queryRaw).mock.calls[0][0] as { strings: string[]; values: unknown[] };
    const sql = query.strings.join("?");
    expect(sql).toContain('LEFT JOIN "PayableNote" pn ON pn."quoteId" = q.id');
    expect(sql).toContain('(pn.id IS NULL OR pn.status::text IN');
    expect(query.values).toContain("ISSUED");
    expect(query.values).not.toContain("DRAFT");
    expect(sql).toContain("q.operation::text = 'WORK'");
    expect(sql).toContain('q."deletedAt" IS NULL');
    expect(query.values).toEqual(expect.arrayContaining(["REJECTED", "CANCELLED", "ARCHIVED"]));
  });

  it("keeps SALE issuance and archive membership separate from payment status", async () => {
    vi.mocked(prisma.payableNote.findFirst).mockResolvedValue({ id: "sale" } as never);
    await listCompletedWorkOrders({ start: new Date("2026-08-01"), end: new Date("2026-09-01"), payment: "all", assignee: "all", page: 1 });
    const query = vi.mocked(prisma.$queryRaw).mock.calls[1][0] as { strings: string[]; values: unknown[] };
    const sql = query.strings.join("?");
    expect(sql).toContain('JOIN "Quote" q ON q.id = pn."quoteId"');
    expect(sql).toContain('pn.status::text IN');
    expect(sql).toContain('q."deletedAt" IS NULL');
    expect(query.values).toContain("ISSUED");
    expect(query.values).toEqual(expect.arrayContaining(["REJECTED", "CANCELLED", "ARCHIVED"]));
    expect(sql).not.toContain("HAVING");
  });

  it("expressly includes archived and cancelled notes without admitting drafts or changing balances", async () => {
    vi.mocked(prisma.payableNote.findFirst).mockResolvedValue({ id: "sale" } as never);
    await listCompletedWorkOrders({ start: new Date("2026-08-01"), end: new Date("2026-09-01"), payment: "pending", assignee: "all", page: 1, showArchived: true, showCancelled: true });
    for (const [raw] of vi.mocked(prisma.$queryRaw).mock.calls) {
      const query = raw as { strings: string[]; values: unknown[] };
      expect(query.values).toContain("ISSUED");
      expect(query.values).toContain("CANCELLED");
      expect(query.values).not.toContain("ARCHIVED");
      expect(query.values).not.toContain("DRAFT");
      expect(query.strings.join("?")).toMatch(/HAVING .* > 0/);
    }
  });

  it.each([
    { showArchived: true, showCancelled: false, hidden: "CANCELLED", visible: "ARCHIVED" },
    { showArchived: false, showCancelled: true, hidden: "ARCHIVED", visible: "CANCELLED" },
  ])("keeps archive and cancellation independent: $showArchived/$showCancelled", async ({ hidden, visible, ...flags }) => {
    await listCompletedWorkOrders({ start: new Date("2026-08-01"), end: new Date("2026-09-01"), payment: "all", assignee: "all", page: 1, ...flags });
    const query = vi.mocked(prisma.$queryRaw).mock.calls[0][0] as { strings: string[]; values: unknown[] };
    expect(query.values).toContain(hidden);
    // Inspect quote status parameters separately from payable-note statuses.
    const statusListStart = query.strings.findIndex((part) => part.includes('q.status::text NOT IN'));
    expect(statusListStart).toBeGreaterThan(-1);
    expect(query.values.slice(statusListStart, statusListStart + 2)).toEqual(["REJECTED", hidden]);
    if (visible === "ARCHIVED") expect(query.values).not.toContain(visible);
    expect(vi.mocked(prisma.payableNote.findFirst).mock.calls[0][0]).toMatchObject({
      where: { status: { in: flags.showCancelled ? ["ISSUED", "CANCELLED"] : ["ISSUED"] } },
    });
  });

  it.each(["all", "pending", "paid"] as const)("filters and paginates %s Notas before hydration", async (payment) => {
    await listCompletedWorkOrders({ start: new Date("2026-08-03T06:00:00Z"), end: new Date("2026-08-10T06:00:00Z"), payment, assignee: "all", page: 2 });
    const query = (prisma.$queryRaw as ReturnType<typeof vi.fn>).mock.calls[0][0];
    const sql = query.strings.join("?");
    expect(sql).toContain('wo.status::text = ?');
    expect(sql).toContain('wo."completedAt" >= ?');
    expect(sql).toContain('wo."completedAt" < ?');
    expect(sql).toContain('LEFT JOIN "SettlementAgreement" sa');
    expect(sql).toContain('COALESCE(sa."settlementTotalCents", q."totalCents")');
    expect(sql).toContain('ORDER BY wo."completedAt" DESC, wo.id DESC');
    expect(sql).not.toContain("LIMIT");
    expect(sql.includes("HAVING")).toBe(payment !== "all");
    if (payment === "pending") expect(sql).toMatch(/HAVING .* > 0/);
    if (payment === "paid") expect(sql).toMatch(/HAVING .* = 0/);
    expect(sql).not.toContain('FROM "WorkAssignment"');
    expect(query.values).toEqual(expect.arrayContaining(["PAID", "COMPLETED"]));
    expect(prisma.workOrder.findMany).not.toHaveBeenCalled();
  });

  it("applies workshop and master predicates before pagination", async () => {
    const input = { start: new Date("2026-08-03T06:00:00Z"), end: new Date("2026-08-10T06:00:00Z"), payment: "all" as const, page: 1 };

    await listCompletedWorkOrders({ ...input, assignee: "workshop" });
    const workshopQuery = (prisma.$queryRaw as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(workshopQuery.strings.join("?")).toContain('wo."isSpecial" = true');

    await listCompletedWorkOrders({ ...input, assignee: "a0b1c2d3-1234-4abc-8def-1234567890ab" });
    const masterQuery = (prisma.$queryRaw as ReturnType<typeof vi.fn>).mock.calls[1][0];
    const sql = masterQuery.strings.join("?");
    expect(sql).toContain('FROM "WorkAssignment" wa');
    expect(sql).toContain('wa.status::text <> ?');
    expect(sql).toContain('worker."workerKind"::text = ?');
    expect(masterQuery.values).toEqual(expect.arrayContaining(["CANCELLED", "MASTER", "a0b1c2d3-1234-4abc-8def-1234567890ab"]));
  });

  it("reports an empty page and detects the next page without unbounded hydration", async () => {
    const input = { start: new Date("2026-08-03T06:00:00Z"), end: new Date("2026-08-10T06:00:00Z"), payment: "all" as const, assignee: "all", page: 1 };
    const empty = await listCompletedWorkOrders(input);
    expect(empty).toMatchObject({ workOrders: [], hasNextPage: false });
    (prisma.$queryRaw as ReturnType<typeof vi.fn>).mockResolvedValue(Array.from({ length: 21 }, (_, index) => ({ id: String(index), paidCents: BigInt(0) })));
    const bounded = await listCompletedWorkOrders(input);
    expect(bounded.hasNextPage).toBe(true);
    expect(prisma.workOrder.findMany).toHaveBeenLastCalledWith(expect.objectContaining({ where: { id: { in: Array.from({ length: 20 }, (_, index) => String(index)) } } }));
  });

  it("only loads closure-ready completed work for Nota routes", async () => {
    (prisma.workOrder.findFirst as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: "wo-1",
      status: "COMPLETED",
      quote: {
        customerId: null,
        vehicle: null,
        vehicleSnapshot: { plate: "ABC-123" },
        subtotalCents: 10_000,
        discountCents: 0,
        taxCents: 1_600,
        totalCents: 11_600,
        taxEnabled: true,
        items: [],
        sections: [{ items: [{ type: "LABOR", description: "Service", quantity: 1, unitPriceCents: 10_000, totalCents: 10_000 }] }],
      },
      assignments: [],
    });

    await expect(getCompletedWorkOrderById("wo-1")).resolves.toMatchObject({ id: "wo-1", status: "COMPLETED" });
    expect(prisma.workOrder.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "wo-1", status: "COMPLETED" },
    }));
  });

  it("excludes reversed payments from completed-list totals and exposes the active payment id", async () => {
    const input = { start: new Date("2026-08-03T06:00:00Z"), end: new Date("2026-08-10T06:00:00Z"), payment: "all" as const, assignee: "all", page: 1 };
    (prisma.$queryRaw as ReturnType<typeof vi.fn>).mockResolvedValue([
      { id: "wo-paid", payableNoteId: "pn-paid", effectiveTotalCents: BigInt(10_000), paidCents: BigInt(5_000), activePaymentId: "pay-active" },
      { id: "wo-reversed", payableNoteId: null, effectiveTotalCents: BigInt(8_000), paidCents: BigInt(0), activePaymentId: null },
    ]);
    (prisma.workOrder.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([
      {
        id: "wo-paid",
        status: "COMPLETED",
        completedAt: new Date("2026-08-05T10:00:00Z"),
        isSpecial: false,
        quote: { id: "quote-paid", number: "COT-001", customer: { name: "Cliente A" }, vehicle: null, totalCents: 10_000, items: [], sections: [] },
        assignments: [],
      },
      {
        id: "wo-reversed",
        status: "COMPLETED",
        completedAt: new Date("2026-08-05T10:00:00Z"),
        isSpecial: false,
        quote: { id: "quote-reversed", number: "COT-002", customer: { name: "Cliente B" }, vehicle: null, totalCents: 8_000, items: [], sections: [] },
        assignments: [],
      },
    ]);

    const result = await listCompletedWorkOrders(input);

    const query = (prisma.$queryRaw as ReturnType<typeof vi.fn>).mock.calls[0][0];
    const sql = query.strings.join("?");
    expect(sql).toContain('p."reversedAt" IS NULL');
    expect(sql).toContain('"activePaymentId"');

    const paidRow = result.workOrders.find((wo) => wo.id === "wo-paid");
    const reversedRow = result.workOrders.find((wo) => wo.id === "wo-reversed");
    expect(paidRow?.quote.paidCents).toBe(5_000);
    expect(paidRow?.quote.remainingCents).toBe(5_000);
    expect(paidRow?.quote.activePaymentId).toBe("pay-active");
    expect(reversedRow?.quote.paidCents).toBe(0);
    expect(reversedRow?.quote.remainingCents).toBe(8_000);
    expect(reversedRow?.quote.activePaymentId).toBeNull();
    expect(sql).toContain('pn.id AS "payableNoteId"');
    expect(paidRow?.payableNoteId).toBe("pn-paid");
    expect(reversedRow?.payableNoteId).toBeNull();
  });

  it("uses the active settlement total for Nota balances and hydrated payment inputs", async () => {
    const input = { start: new Date("2026-08-03T06:00:00Z"), end: new Date("2026-08-10T06:00:00Z"), payment: "all" as const, assignee: "all" as const, page: 1 };
    (prisma.$queryRaw as ReturnType<typeof vi.fn>).mockResolvedValue([{
      id: "wo-settled",
      effectiveTotalCents: BigInt(9_280),
      paidCents: BigInt(3_000),
      activePaymentId: "pay-1",
      activePaymentMethod: "TRANSFER",
      activePaymentAmountCents: BigInt(3_000),
    }]);
    (prisma.workOrder.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([{
      id: "wo-settled",
      status: "COMPLETED",
      quote: { id: "quote-1", number: "COT-01", totalCents: 11_600, items: [], sections: [] },
      assignments: [],
    }]);

    const result = await listCompletedWorkOrders(input);
    const workOrder = result.workOrders[0];

    expect(workOrder?.quote.effectiveTotalCents).toBe(9_280);
    expect(workOrder?.quote.paidCents).toBe(3_000);
    expect(workOrder?.quote.remainingCents).toBe(6_280);
  });

  it("hides a completed work order from Nota routes when closure data is invalid", async () => {
    (prisma.workOrder.findFirst as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: "wo-1",
      status: "COMPLETED",
      quote: {
        customerId: "customer-1",
        vehicle: null,
        vehicleSnapshot: null,
        subtotalCents: null,
        discountCents: 0,
        taxCents: null,
        totalCents: null,
        taxEnabled: false,
        items: [],
        sections: [{ items: [{ type: "LABOR", description: "Service", quantity: 1, unitPriceCents: null, totalCents: null }] }],
      },
      assignments: [],
    });

    await expect(getCompletedWorkOrderById("wo-1")).resolves.toBeNull();
  });

  it("filters by customerId when specified", async () => {
    const input = {
      start: new Date("2026-08-03T06:00:00Z"),
      end: new Date("2026-08-10T06:00:00Z"),
      payment: "all" as const,
      assignee: "all" as const,
      customerId: "cust-12345",
      page: 1,
    };

    await listCompletedWorkOrders(input);
    const query = (prisma.$queryRaw as ReturnType<typeof vi.fn>).mock.calls[0][0];
    const sql = query.strings.join("?");
    expect(sql).toContain('q."customerId" = ?');
    expect(query.values).toContain("cust-12345");
  });

  it("applies overdue and current morosidad filters", async () => {
    const input = {
      start: new Date("2026-08-03T06:00:00Z"),
      end: new Date("2026-08-10T06:00:00Z"),
      payment: "all" as const,
      assignee: "all" as const,
      page: 1,
    };

    await listCompletedWorkOrders({ ...input, overdue: "overdue" });
    const overdueQuery = (prisma.$queryRaw as ReturnType<typeof vi.fn>).mock.calls[0][0];
    const overdueSql = overdueQuery.strings.join("?");
    expect(overdueSql).toContain('wo."paymentDueDate" IS NOT NULL AND wo."paymentDueDate" < ?');

    await listCompletedWorkOrders({ ...input, overdue: "current" });
    const currentQuery = (prisma.$queryRaw as ReturnType<typeof vi.fn>).mock.calls[1][0];
    const currentSql = currentQuery.strings.join("?");
    expect(currentSql).toContain('wo."paymentDueDate" IS NULL OR wo."paymentDueDate" >= ?');
  });

  it("returns calculated totals for period and active filters", async () => {
    const input = {
      start: new Date("2026-08-03T06:00:00Z"),
      end: new Date("2026-08-10T06:00:00Z"),
      payment: "all" as const,
      assignee: "all" as const,
      page: 1,
    };

    (prisma.$queryRaw as ReturnType<typeof vi.fn>).mockResolvedValue([
      {
        id: "wo-1",
        paidCents: BigInt(5_000),
        activePaymentId: "pay-1",
        activePaymentMethod: "TRANSFER",
        activePaymentAmountCents: BigInt(5_000),
        totalPaidCents: BigInt(15_000),
        totalPendingCents: BigInt(25_000),
        totalOverdueCents: BigInt(10_000),
      },
    ]);

    (prisma.workOrder.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([
      {
        id: "wo-1",
        status: "COMPLETED",
        completedAt: new Date("2026-08-05T10:00:00Z"),
        isSpecial: false,
        paymentDueDate: new Date("2026-08-12T10:00:00Z"),
        quote: { id: "q-1", number: "COT-01", totalCents: 10_000, items: [], sections: [] },
        assignments: [],
      },
    ]);

    const result = await listCompletedWorkOrders(input);

    expect(result.totals).toEqual({
      totalPaidCents: 15_000,
      totalPendingCents: 25_000,
      totalOverdueCents: 10_000,
    });
  });

  it.each([false, true].flatMap((operational) => [
    { name: "mixed Decimal windows", operational, work: [89_000, 5_968_001, 316_001], sale: [0, 4_500, 4_500], expected: [89_000, 5_972_501, 320_501] },
    { name: "WORK Decimal without SALE", operational, work: [89_000, 5_968_001, 316_001], sale: null, expected: [89_000, 5_968_001, 316_001] },
    { name: "SALE Decimal without WORK", operational, work: null, sale: [900, 4_500, 4_500], expected: [900, 4_500, 4_500] },
    { name: "zero Decimal windows", operational, work: [0, 0, 0], sale: [0, 0, 0], expected: [0, 0, 0] },
    { name: "missing windows", operational, work: null, sale: null, expected: [0, 0, 0] },
  ]))("adds $name numerically before formatting (operational=$operational)", async ({ work, sale, expected, operational }) => {
    // Synthetic NUMERIC results, not the live September records or an assumed $100k total.
    const windowRow = (id: string, values: number[] | null) => values ? [{
      id, completedAt: new Date("2026-09-15T12:00:00Z"), issuedAt: new Date("2026-09-15T12:00:00Z"),
      totalPaidCents: new Prisma.Decimal(values[0]),
      totalPendingCents: new Prisma.Decimal(values[1]),
      totalOverdueCents: new Prisma.Decimal(values[2]),
    }] : [];
    vi.mocked(prisma.$queryRaw).mockResolvedValueOnce(windowRow("work", work));
    vi.mocked(prisma.payableNote.findFirst).mockResolvedValue(sale ? { id: "sale" } as never : null);
    if (sale) vi.mocked(prisma.$queryRaw).mockResolvedValueOnce(windowRow("sale", sale));
    const result = await listCompletedWorkOrders({
      start: new Date("2026-09-01T06:00:00Z"), end: new Date("2026-10-01T06:00:00Z"),
      payment: "all", assignee: "all", page: 1,
    }, operational ? { operationalFilters: true } : {});
    expect(result.totals).toEqual({
      totalPaidCents: expected[0], totalPendingCents: expected[1], totalOverdueCents: expected[2],
    });
    expect(Object.values(result.totals).every(Number.isSafeInteger)).toBe(true);
  });

  it("lists an issued SALE payable note without hydrating a WorkOrder", async () => {
    const input = {
      start: new Date("2026-08-03T06:00:00Z"),
      end: new Date("2026-08-10T06:00:00Z"),
      payment: "all" as const,
      assignee: "all" as const,
      page: 1,
    };
    (prisma.$queryRaw as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{
        id: "sale-note-1",
        effectiveTotalCents: BigInt(2_500),
        paidCents: BigInt(1_000),
        activePaymentId: "payment-1",
        activePaymentMethod: "TRANSFER",
        activePaymentAmountCents: BigInt(1_000),
        issuedAt: new Date("2026-08-05T10:00:00Z"),
        totalPaidCents: BigInt(1_000),
        totalPendingCents: BigInt(1_500),
        totalOverdueCents: BigInt(1_500),
      }]);
    (prisma.payableNote.findFirst as ReturnType<typeof vi.fn>).mockResolvedValue({ id: "sale-note-1" });
    (prisma.payableNote.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([{
      id: "sale-note-1",
      referenceNumber: "N-080526-01",
      issuedAt: new Date("2026-08-05T10:00:00Z"),
      paymentDueDate: null,
      quote: {
        id: "sale-quote-1",
        number: "COT-001",
        customer: { name: "Sale customer" },
        vehicle: null,
        totalCents: 2_500,
        items: [],
        sections: [],
        sharedQuotes: [],
      },
    }]);

    const result = await listCompletedWorkOrders(input);
    const saleQuery = (prisma.$queryRaw as ReturnType<typeof vi.fn>).mock.calls[1][0];
    const saleSql = saleQuery.strings.join("?");

    expect(result.workOrders[0]).toMatchObject({
      kind: "SALE",
      payableNoteId: "sale-note-1",
      number: "N-080526-01",
      quote: { paidCents: 1_000, remainingCents: 1_500 },
    });
    expect(result.totals).toEqual({ totalPaidCents: 1_000, totalPendingCents: 1_500, totalOverdueCents: 1_500 });
    expect(saleSql).toContain('SUM(COALESCE(SUM(pa."amountCents")');
    expect(saleSql).toContain('FILTER (WHERE pa."reversedAt" IS NULL AND p.id IS NOT NULL');
    expect(saleSql).toContain('pn."paymentDueDate" < ?');
    expect(saleSql).not.toContain('SUM(COALESCE(pa."amountCents", 0)) FILTER');
    expect(prisma.workOrder.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: { in: [] } } }));
  });

  it("paginates one globally ordered WORK and SALE result set without duplicate or missing IDs", async () => {
    const input = {
      start: new Date("2026-08-03T06:00:00Z"),
      end: new Date("2026-08-10T06:00:00Z"),
      payment: "all" as const,
      assignee: "all" as const,
      page: 2,
    };
    const rows = Array.from({ length: 21 }, (_, index) => ({
      id: `note-${String(index + 1).padStart(2, "0")}`,
      totalPaidCents: new Prisma.Decimal(0),
      totalPendingCents: new Prisma.Decimal(index % 2 === 0 ? 1_100 : 1_000),
      totalOverdueCents: new Prisma.Decimal(0),
      effectiveTotalCents: BigInt(100),
      paidCents: BigInt(0),
      activePaymentId: null,
      activePaymentMethod: null,
      activePaymentAmountCents: null,
      completedAt: new Date(Date.UTC(2026, 7, 9, 23, 59, 59 - index)),
      issuedAt: new Date(Date.UTC(2026, 7, 9, 23, 59, 59 - index)),
    }));
    (prisma.$queryRaw as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce(rows.filter((_, index) => index % 2 === 0))
      .mockResolvedValueOnce(rows.filter((_, index) => index % 2 === 1))
      .mockResolvedValueOnce(rows.filter((_, index) => index % 2 === 0))
      .mockResolvedValueOnce(rows.filter((_, index) => index % 2 === 1));
    (prisma.payableNote.findFirst as ReturnType<typeof vi.fn>).mockResolvedValue({ id: "sale-candidate" });
    (prisma.workOrder.findMany as ReturnType<typeof vi.fn>).mockImplementation(async ({ where }: { where: { id: { in: string[] } } }) =>
      where.id.in.map((id) => ({ id, status: "COMPLETED", completedAt: new Date("2026-08-09T23:59:59Z"), quote: { id: `quote-${id}`, totalCents: 100, items: [], sections: [] }, assignments: [] })),
    );
    (prisma.payableNote.findMany as ReturnType<typeof vi.fn>).mockImplementation(async ({ where }: { where: { id: { in: string[] } } }) =>
      where.id.in.map((id) => ({ id, referenceNumber: id, issuedAt: new Date("2026-08-09T23:59:59Z"), paymentDueDate: null, quote: { id: `quote-${id}`, totalCents: 100, items: [], sections: [], sharedQuotes: [] } })),
    );

    const pageOne = await listCompletedWorkOrders({ ...input, page: 1 });
    const pageTwo = await listCompletedWorkOrders(input);
    const ids = [...pageOne.workOrders, ...pageTwo.workOrders].map(({ id }) => id);

    expect(pageOne.workOrders).toHaveLength(20);
    expect(pageOne.hasNextPage).toBe(true);
    expect(pageTwo.workOrders.map(({ id }) => id)).toEqual(["note-21"]);
    expect(pageTwo.hasNextPage).toBe(false);
    expect(pageOne.totals).toEqual({ totalPaidCents: 0, totalPendingCents: 2_100, totalOverdueCents: 0 });
    expect(pageTwo.totals).toEqual(pageOne.totals);
    expect(new Set(ids).size).toBe(21);
    expect(ids).toEqual(rows.map(({ id }) => id));
  });

  it("reports full filtered-set totals and hasNextPage when the requested page is empty", async () => {
    (prisma.$queryRaw as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce([{ id: "work-1", totalPaidCents: BigInt(400), totalPendingCents: BigInt(600), totalOverdueCents: BigInt(200) }])
      .mockResolvedValueOnce([{ id: "sale-1", totalPaidCents: BigInt(300), totalPendingCents: BigInt(700), totalOverdueCents: BigInt(100) }]);
    (prisma.payableNote.findFirst as ReturnType<typeof vi.fn>).mockResolvedValue({ id: "sale-candidate" });

    const result = await listCompletedWorkOrders({
      start: new Date("2026-08-03T06:00:00Z"),
      end: new Date("2026-08-10T06:00:00Z"),
      payment: "all",
      assignee: "all",
      page: 3,
    });

    expect(result.workOrders).toEqual([]);
    expect(result.hasNextPage).toBe(false);
    expect(result.totals).toEqual({ totalPaidCents: 700, totalPendingCents: 1300, totalOverdueCents: 300 });
  });

  it("applies the shared period/payment/customer/overdue filters to both note kinds", async () => {
    vi.mocked(prisma.payableNote.findFirst).mockResolvedValue({ id: "sale" } as never);
    const input = {
      start: new Date("2026-08-03T06:00:00Z"),
      end: new Date("2026-08-10T06:00:00Z"),
      payment: "pending" as const,
      assignee: "all" as const,
      customerId: "customer-shared",
      overdue: "overdue" as const,
      page: 1,
    };
    await listCompletedWorkOrders(input);

    const [workQuery, saleQuery] = (prisma.$queryRaw as ReturnType<typeof vi.fn>).mock.calls.map(([query]) => query);
    const workSql = workQuery.strings.join("?");
    const saleSql = saleQuery.strings.join("?");
    expect(workSql).toContain('wo."completedAt" >= ?');
    expect(workSql).toContain('q."customerId" = ?');
    expect(workSql).toContain('wo."paymentDueDate" IS NOT NULL');
    expect(saleSql).toContain('pn."issuedAt" >= ?');
    expect(saleSql).toContain('pn."customerId" = ?');
    expect(saleSql).toContain('pn."paymentDueDate" IS NOT NULL');
    expect(workQuery.values).toContain("customer-shared");
    expect(saleQuery.values).toContain("customer-shared");
  });

  it("keeps SALE records out when a WORK assignee is selected", async () => {
    await listCompletedWorkOrders({
      start: new Date("2026-08-03T06:00:00Z"),
      end: new Date("2026-08-10T06:00:00Z"),
      payment: "all",
      assignee: "a0b1c2d3-1234-4abc-8def-1234567890ab",
      page: 1,
    });

    expect(prisma.payableNote.findFirst).not.toHaveBeenCalled();
  });
});


describe("additive operational query filters", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(prisma.workOrder.findMany).mockResolvedValue([]);
    vi.mocked(prisma.payableNote.findMany).mockResolvedValue([]);
    vi.mocked(prisma.payableNote.findFirst).mockResolvedValue({ id: "sale" } as never);
    vi.mocked(prisma.$queryRaw).mockResolvedValue([]);
  });

  it("bounds active work only through the new paginated query with execution/responsible/scheduling predicates", async () => {
    const result = await listPaginatedActiveWorkOrders({ number: "OT-42", concept: "aceite", plate: "ABC", economicNumber: "ECO", execution: "PLANNED", assignee: "workshop", scheduledFrom: "2021-04-03", scheduledTo: "2021-04-04", dateFrom: "2026-08-01", dateTo: "2026-08-31", page: "2" });
    const call = vi.mocked(prisma.workOrder.findMany).mock.lastCall![0]!;
    expect(call).toMatchObject({ skip: 20, take: 21, orderBy: [{ createdAt: "desc" }, { id: "desc" }], where: { status: "PLANNED", isSpecial: true, scheduledFor: { gte: new Date("2021-04-03T06:00:00Z"), lt: new Date("2021-04-05T05:00:00Z") }, quote: { operation: "WORK", operationalDate: { gte: new Date("2026-08-01"), lt: new Date("2026-09-01") } } } });
    for (const text of ["OT-42", "aceite", "ABC", "ECO", "vehicleSnapshot"]) expect(JSON.stringify(call.where)).toContain(text);
    expect(result).toEqual({ workOrders: [], page: 2, hasNextPage: false });
    await listActiveWorkOrders();
    expect(vi.mocked(prisma.workOrder.findMany).mock.lastCall![0]).not.toHaveProperty("take");
  });

  it("filters the paused marker without treating it as a status", async () => {
    await listPaginatedActiveWorkOrders({ execution: "ON_HOLD" });
    expect(vi.mocked(prisma.workOrder.findMany).mock.lastCall![0]!.where).toMatchObject({
      status: { in: ["ASSIGNED", "IN_PROGRESS"] },
      onHoldAt: { not: null },
    });
  });

  it("finds active work by the driver typed in the unified search, and counts exactly what the list would show", async () => {
    await listPaginatedActiveWorkOrders({ number: "Mariachi" });
    const listed = vi.mocked(prisma.workOrder.findMany).mock.lastCall![0]!.where;
    expect(JSON.stringify(listed)).toContain("customerContact");
    expect(JSON.stringify(listed)).toContain("contactSnapshot");

    vi.mocked(prisma.workOrder.count).mockResolvedValue(3);
    await expect(countFilteredActiveWorkOrders({ number: "Mariachi", page: "4" })).resolves.toBe(3);
    expect(vi.mocked(prisma.workOrder.count).mock.lastCall![0]).toEqual({ where: listed });
  });

  it("matches the driver in the notes SQL, in the live contact and in the quote snapshot", async () => {
    await listCompletedWorkOrders({ start: new Date("2026-08-01"), end: new Date("2026-09-01"), payment: "all", assignee: "all", page: 1, number: "Mariachi" }, { operationalFilters: true });
    for (const [raw] of vi.mocked(prisma.$queryRaw).mock.calls) {
      const q = raw as { strings: string[]; values: unknown[] };
      const sql = q.strings.join("?");
      expect(sql).toContain('"CustomerContact"');
      expect(sql).toContain('"Customer" cu');
      expect(sql).toContain("contactSnapshot");
      expect(q.values).toContain("%Mariachi%");
    }
  });

  it.each(["all", "SALE", "WORK"] as const)("reconciles %s responsible before selecting either note kind", async (kind) => {
    await listCompletedWorkOrders({ start: new Date("2026-08-01"), end: new Date("2026-09-01"), payment: "all", assignee: "workshop", kind, page: 1 }, { operationalFilters: true });
    expect(prisma.payableNote.findFirst).toHaveBeenCalledTimes(kind === "WORK" ? 0 : 1);
    const sql = vi.mocked(prisma.$queryRaw).mock.calls.map(([q]) => (q as { strings: string[] }).strings.join("?")).join(";");
    expect(sql.includes('wo."isSpecial" = true')).toBe(kind === "WORK");
  });

  it("applies common criteria to WORK and SALE SQL before aggregation and global pagination", async () => {
    await listCompletedWorkOrders({ start: new Date("2026-08-01"), end: new Date("2026-09-01"), payment: "pending", assignee: "all", page: 3, number: "42", concept: "aceite", plate: "ABC", economicNumber: "ECO", dateFrom: new Date("2026-08-03"), dateTo: new Date("2026-08-04") }, { operationalFilters: true });
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
    for (const [raw] of vi.mocked(prisma.$queryRaw).mock.calls) {
      const q = raw as { strings: string[]; values: unknown[] };
      const sql = q.strings.join("?");
      for (const token of ['"QuoteItem"', '"Vehicle"', '"vehicleSnapshot"', 'ILIKE', 'GROUP BY', 'HAVING']) expect(sql).toContain(token);
      expect(q.values).toEqual(expect.arrayContaining(["%42%", "%aceite%", "%ABC%", "%ECO%", new Date("2026-08-03T06:00:00Z"), new Date("2026-08-05T06:00:00Z")]));
      expect(sql.indexOf('"QuoteItem"')).toBeLessThan(sql.indexOf("GROUP BY"));
      expect(sql).not.toContain("LIMIT");
    }
  });
});


it("filters partial collections on both operational note kinds without modifying balances", async () => {
  vi.clearAllMocks();
  vi.mocked(prisma.payableNote.findFirst).mockResolvedValue({ id: "sale" } as never);
  vi.mocked(prisma.$queryRaw).mockResolvedValue([]);
  await listCompletedWorkOrders({ start: new Date("2026-08-01"), end: new Date("2026-09-01"), payment: "partial", assignee: "all", page: 1 }, { operationalFilters: true });
  expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
  for (const [raw] of vi.mocked(prisma.$queryRaw).mock.calls) {
    expect((raw as { strings: string[] }).strings.join("?")).toMatch(/HAVING .* > 0 AND COALESCE\(SUM/);
  }
});

describe("work order counters for Trabajos", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (prisma.workOrder as unknown as { count: ReturnType<typeof vi.fn> }).count = vi.fn();
  });

  it("counts active work orders with the same base as the Trabajos list, without filters", async () => {
    (prisma.workOrder as unknown as { count: ReturnType<typeof vi.fn> }).count.mockResolvedValueOnce(3);
    await expect(countActiveWorkOrders()).resolves.toBe(3);

    expect((prisma.workOrder as unknown as { count: ReturnType<typeof vi.fn> }).count).toHaveBeenCalledWith({
      where: { status: { in: ["PLANNED", "ASSIGNED", "IN_PROGRESS"] }, quote: { operation: "WORK", deletedAt: null, status: { notIn: ["REJECTED", "CANCELLED", "ARCHIVED"] } } },
    });
  });

  it("counts completed WORK orders on visible quotes, the same membership Notas uses by default", async () => {
    (prisma.workOrder as unknown as { count: ReturnType<typeof vi.fn> }).count.mockResolvedValueOnce(9);
    await expect(countCompletedWorkOrders()).resolves.toBe(9);

    expect((prisma.workOrder as unknown as { count: ReturnType<typeof vi.fn> }).count).toHaveBeenCalledWith({
      where: { status: "COMPLETED", quote: { operation: "WORK", deletedAt: null, status: { notIn: ["REJECTED", "CANCELLED", "ARCHIVED"] } } },
    });
  });
});
