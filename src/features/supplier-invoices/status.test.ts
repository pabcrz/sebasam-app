import { describe, expect, it } from "vitest";
import { isSupplierInvoiceOverdue, supplierInvoiceCoverage } from "./status";

describe("supplierInvoiceCoverage", () => {
  it("is pending when nothing was paid", () => {
    expect(supplierInvoiceCoverage(400000, 0)).toEqual({ coveredCents: 0, pendingCents: 400000, status: "PENDING" });
  });

  it("is partial when more than the tolerance is missing", () => {
    expect(supplierInvoiceCoverage(400000, 100000)).toEqual({ coveredCents: 100000, pendingCents: 300000, status: "PARTIAL" });
    expect(supplierInvoiceCoverage(400000, 399899).status).toBe("PARTIAL");
  });

  it("is paid when only the tolerance is missing", () => {
    expect(supplierInvoiceCoverage(400000, 399900)).toEqual({ coveredCents: 399900, pendingCents: 0, status: "PAID" });
  });

  it("clamps pending to zero when paid more than the total", () => {
    expect(supplierInvoiceCoverage(400000, 450000)).toEqual({ coveredCents: 450000, pendingCents: 0, status: "PAID" });
  });

  it("never calls an unpaid invoice paid because of the tolerance", () => {
    expect(supplierInvoiceCoverage(50, 0).status).toBe("PENDING");
  });
});

describe("isSupplierInvoiceOverdue", () => {
  const today = new Date("2026-12-10T00:00:00.000Z");

  it("is overdue when the due date passed and it is not paid", () => {
    const dueDate = new Date("2026-12-09T00:00:00.000Z");
    expect(isSupplierInvoiceOverdue({ dueDate, status: "PENDING", today })).toBe(true);
    expect(isSupplierInvoiceOverdue({ dueDate, status: "PARTIAL", today })).toBe(true);
  });

  it("is not overdue when paid, when due today or later, or without a due date", () => {
    expect(isSupplierInvoiceOverdue({ dueDate: new Date("2026-12-01T00:00:00.000Z"), status: "PAID", today })).toBe(false);
    expect(isSupplierInvoiceOverdue({ dueDate: today, status: "PENDING", today })).toBe(false);
    expect(isSupplierInvoiceOverdue({ dueDate: null, status: "PENDING", today })).toBe(false);
  });
});
