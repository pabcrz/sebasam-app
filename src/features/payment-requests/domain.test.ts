// @vitest-environment node

import crypto from "node:crypto";
import { PaymentRequestStatus } from "@/generated/prisma/client";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import {
  cancelPaymentRequest,
  createPaymentRequestForQuote,
  createPaymentRequestForWorkOrder,
  getOrCreatePaymentRequestForQuote,
  getPaymentRequestByToken,
  PaymentRequestAlreadyExistsError,
  PaymentRequestCancelledError,
  PaymentRequestExpiredError,
  PaymentRequestNotFoundError,
  savePaymentRequestFiscalData,
  setPaymentRequestInvoicePreference,
  createPaymentSlug,
} from "./domain";
import { databaseTestUrl } from "@/lib/database-safety";

let testCustomerId = "";
let testFiscalProfileId = "";
const createdPaymentRequestIds: string[] = [];
const createdWorkOrderIds: string[] = [];
const createdQuoteIds: string[] = [];
const createdFiscalProfileIds: string[] = [];

async function createTestCustomer() {
  const customer = await prisma.customer.create({
    data: { name: "Test Payment Customer" },
  });
  testCustomerId = customer.id;
  return customer;
}

async function createTestQuote(customerId: string, opts?: { taxEnabled?: boolean }) {
  const taxEnabled = opts?.taxEnabled ?? false;
  const quote = await prisma.quote.create({
    data: {
      customerId,
      number: `Q-TEST-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: "Test Quote",
      taxEnabled,
      operationalDate: new Date("2026-07-01T00:00:00.000Z"),
    },
  });

  const section = await prisma.quoteSection.create({
    data: { quoteId: quote.id, name: "General" },
  });

  await prisma.quoteItem.create({
    data: {
      quoteId: quote.id,
      sectionId: section.id,
      type: "LABOR",
      description: "Servicio",
      quantity: 1,
      unitPriceCents: 10000,
      totalCents: 10000,
    },
  });

  const updated = await prisma.quote.update({
    where: { id: quote.id },
    data: {
      subtotalCents: 10000,
      taxCents: taxEnabled ? 1600 : 0,
      totalCents: taxEnabled ? 11600 : 10000,
    },
  });
  createdQuoteIds.push(quote.id);
  return updated;
}

async function createTestWorkOrder(quoteId: string) {
  const workOrder = await prisma.workOrder.create({
    data: {
      quoteId,
      number: `WO-TEST-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    },
  });
  createdWorkOrderIds.push(workOrder.id);
  return workOrder;
}

async function cleanup() {
  if (createdPaymentRequestIds.length > 0) {
    await prisma.paymentRequest.deleteMany({
      where: { id: { in: createdPaymentRequestIds } },
    });
    createdPaymentRequestIds.length = 0;
  }

  if (createdWorkOrderIds.length > 0) {
    await prisma.workOrder.deleteMany({
      where: { id: { in: createdWorkOrderIds } },
    });
    createdWorkOrderIds.length = 0;
  }

  if (createdQuoteIds.length > 0) {
    await prisma.quote.deleteMany({
      where: { id: { in: createdQuoteIds } },
    });
    createdQuoteIds.length = 0;
  }

  if (createdFiscalProfileIds.length > 0) {
    await prisma.customerFiscalProfile.deleteMany({
      where: { id: { in: createdFiscalProfileIds } },
    });
    createdFiscalProfileIds.length = 0;
  }

  if (testFiscalProfileId) {
    await prisma.customerFiscalProfile.deleteMany({
      where: { id: testFiscalProfileId },
    });
    testFiscalProfileId = "";
  }

  if (testCustomerId) {
    await prisma.customer.delete({ where: { id: testCustomerId } }).catch(() => {});
    testCustomerId = "";
  }
}

function mockSlugSuffixes(...suffixes: string[]) {
  const alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
  const values = suffixes.flatMap((suffix) =>
    suffix.split("").map((char) => {
      const index = alphabet.indexOf(char);
      if (index === -1) {
        throw new Error(`Unsupported slug suffix char in test: ${char}`);
      }
      return index;
    }),
  );
  const randomInt = vi.spyOn(crypto, "randomInt") as unknown as {
    mockReturnValueOnce: (value: number) => void;
  };
  for (const value of values) {
    randomInt.mockReturnValueOnce(value);
  }
  return randomInt;
}

const describeDb = databaseTestUrl(process.env) ? describe : describe.skip;

describeDb("payment-requests domain integration", () => {
  beforeEach(async () => {
    await cleanup();
    await createTestCustomer();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await cleanup();
  });

  afterAll(async () => {
    await cleanup();
    await prisma.$disconnect();
  });

describe("createPaymentRequestForQuote", () => {
  it("creates a payment request linked to a quote and customer", async () => {
    const quote = await createTestQuote(testCustomerId);

    const request = await createPaymentRequestForQuote(quote.id);
    createdPaymentRequestIds.push(request.id);

    expect(request.customerId).toBe(testCustomerId);
    expect(request.quoteId).toBe(quote.id);
    expect(request.workOrderId).toBeNull();
    expect(request.status).toBe(PaymentRequestStatus.PENDING);
    expect(request.requiresInvoice).toBe(false);
    // New slug format: P-{numberSuffix}-{8 base62} (e.g. P-0726-03-a1B2c3D4)
    // The prefix is P + quote.number with first char dropped
    const expectedPrefix = `P${quote.number.slice(1)}`;
    const slugPattern = new RegExp(`^${expectedPrefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-[0-9A-Za-z]{8}$`);
    expect(request.token).toMatch(slugPattern);
    expect(request.token.length).toBeLessThan(64);
    expect(request.expiresAt.getTime()).toBeGreaterThan(Date.now());
  });

  it("retries payment slug generation when a quote payment token collides", async () => {
    const collisionQuote = await createTestQuote(testCustomerId);
    const targetQuote = await createTestQuote(testCustomerId);
    const collisionToken = `P${targetQuote.number.slice(1)}-00000000`;
    const existing = await prisma.paymentRequest.create({
      data: {
        token: collisionToken,
        status: PaymentRequestStatus.CANCELLED,
        customerId: testCustomerId,
        quoteId: collisionQuote.id,
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
    });
    createdPaymentRequestIds.push(existing.id);
    mockSlugSuffixes("00000000", "11111111");

    const request = await createPaymentRequestForQuote(targetQuote.id);
    createdPaymentRequestIds.push(request.id);

    expect(request.token).toBe(`P${targetQuote.number.slice(1)}-11111111`);
  });

  it("keeps tax-enabled quote requests pending while preserving invoice metadata", async () => {
    const quote = await createTestQuote(testCustomerId, { taxEnabled: true });

    const request = await createPaymentRequestForQuote(quote.id);
    createdPaymentRequestIds.push(request.id);

    expect(request.status).toBe(PaymentRequestStatus.PENDING);
    expect(request.requiresInvoice).toBe(true);
  });

  it("prevents duplicate active requests for the same quote", async () => {
    const quote = await createTestQuote(testCustomerId);

    const first = await createPaymentRequestForQuote(quote.id);
    createdPaymentRequestIds.push(first.id);

    await expect(createPaymentRequestForQuote(quote.id)).rejects.toThrow(
      PaymentRequestAlreadyExistsError,
    );
  });
});

describe("getOrCreatePaymentRequestForQuote", () => {
  it("creates a payment request when none exists", async () => {
    const quote = await createTestQuote(testCustomerId);

    const request = await getOrCreatePaymentRequestForQuote(quote.id);
    createdPaymentRequestIds.push(request.id);

    expect(request.customerId).toBe(testCustomerId);
    expect(request.quoteId).toBe(quote.id);
    expect(request.status).toBe(PaymentRequestStatus.PENDING);
    expect(request.requiresInvoice).toBe(false);
    // New slug format
    const expectedPrefix = `P${quote.number.slice(1)}`;
    const slugPattern = new RegExp(`^${expectedPrefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-[0-9A-Za-z]{8}$`);
    expect(request.token).toMatch(slugPattern);
    expect(request.token.length).toBeLessThan(64);
    expect(request.expiresAt.getTime()).toBeGreaterThan(Date.now());
  });

  it("reuses the same active request on subsequent calls", async () => {
    const quote = await createTestQuote(testCustomerId);

    const first = await getOrCreatePaymentRequestForQuote(quote.id);
    createdPaymentRequestIds.push(first.id);

    const second = await getOrCreatePaymentRequestForQuote(quote.id);

    expect(second.id).toBe(first.id);
    expect(second.token).toBe(first.token);
  });

  it("creates a new request after the active one is cancelled", async () => {
    const quote = await createTestQuote(testCustomerId);

    const first = await getOrCreatePaymentRequestForQuote(quote.id);
    createdPaymentRequestIds.push(first.id);

    await cancelPaymentRequest(first.id);

    const second = await getOrCreatePaymentRequestForQuote(quote.id);
    createdPaymentRequestIds.push(second.id);

    expect(second.id).not.toBe(first.id);
    expect(second.token).not.toBe(first.token);
  });

  it("keeps tax-enabled get-or-create requests pending while preserving invoice metadata", async () => {
    const quote = await createTestQuote(testCustomerId, { taxEnabled: true });

    const request = await getOrCreatePaymentRequestForQuote(quote.id);
    createdPaymentRequestIds.push(request.id);

    expect(request.status).toBe(PaymentRequestStatus.PENDING);
    expect(request.requiresInvoice).toBe(true);
  });
});

describe("createPaymentRequestForWorkOrder", () => {
  it("creates a payment request linked to a work order and customer", async () => {
    const quote = await createTestQuote(testCustomerId);
    const workOrder = await createTestWorkOrder(quote.id);

    const request = await createPaymentRequestForWorkOrder(workOrder.id);
    createdPaymentRequestIds.push(request.id);

    expect(request.customerId).toBe(testCustomerId);
    expect(request.workOrderId).toBe(workOrder.id);
    expect(request.quoteId).toBeNull();
    expect(request.status).toBe(PaymentRequestStatus.PENDING);
    expect(request.requiresInvoice).toBe(false);
    expect(request.token).toMatch(new RegExp(`^P${workOrder.number.slice(1)}-[0-9A-Za-z]{8}$`));
  });

  it("keeps tax-enabled work-order requests pending while preserving invoice metadata", async () => {
    const quote = await createTestQuote(testCustomerId, { taxEnabled: true });
    const workOrder = await createTestWorkOrder(quote.id);

    const request = await createPaymentRequestForWorkOrder(workOrder.id);
    createdPaymentRequestIds.push(request.id);

    expect(request.status).toBe(PaymentRequestStatus.PENDING);
    expect(request.requiresInvoice).toBe(true);
  });

  it("prevents duplicate active requests for the same work order", async () => {
    const quote = await createTestQuote(testCustomerId);
    const workOrder = await createTestWorkOrder(quote.id);

    const first = await createPaymentRequestForWorkOrder(workOrder.id);
    createdPaymentRequestIds.push(first.id);

    await expect(createPaymentRequestForWorkOrder(workOrder.id)).rejects.toThrow(
      PaymentRequestAlreadyExistsError,
    );
  });
});

describe("getPaymentRequestByToken", () => {
  it("returns the request and marks PENDING as VIEWED", async () => {
    const quote = await createTestQuote(testCustomerId, { taxEnabled: true });
    const created = await createPaymentRequestForQuote(quote.id);
    createdPaymentRequestIds.push(created.id);

    expect(created.status).toBe(PaymentRequestStatus.PENDING);
    expect(created.requiresInvoice).toBe(true);

    const request = await getPaymentRequestByToken(created.token);

    expect(request.id).toBe(created.id);
    expect(request.status).toBe(PaymentRequestStatus.VIEWED);
    expect(request.requiresInvoice).toBe(true);
    expect(request.viewedAt).not.toBeNull();
  });

  it("refreshes a stale payable total before returning a payment link", async () => {
    const quote = await createTestQuote(testCustomerId, { taxEnabled: true });
    const created = await createPaymentRequestForQuote(quote.id);
    createdPaymentRequestIds.push(created.id);

    await prisma.quoteItem.updateMany({
      where: { quoteId: quote.id },
      data: { unitPriceCents: 15000 },
    });

    const request = await getPaymentRequestByToken(created.token);

    expect(request.payableSubtotalCents).toBe(15000);
    expect(request.payableTaxCents).toBe(2400);
    expect(request.payableTotalCents).toBe(17400);
  });

  it("throws NotFound for an invalid token", async () => {
    await expect(getPaymentRequestByToken("invalid-token")).rejects.toThrow(
      PaymentRequestNotFoundError,
    );
  });

  it("throws Expired when the request is past expiration", async () => {
    const quote = await createTestQuote(testCustomerId);
    const request = await prisma.paymentRequest.create({
      data: {
        token: `expired-token-${Date.now()}`,
        status: PaymentRequestStatus.PENDING,
        customerId: testCustomerId,
        quoteId: quote.id,
        expiresAt: new Date(Date.now() - 1000),
      },
    });
    createdPaymentRequestIds.push(request.id);

    await expect(getPaymentRequestByToken(request.token)).rejects.toThrow(
      PaymentRequestExpiredError,
    );

    const updated = await prisma.paymentRequest.findUnique({ where: { id: request.id } });
    expect(updated?.status).toBe(PaymentRequestStatus.EXPIRED);
  });

  it("throws Cancelled for a cancelled request", async () => {
    const quote = await createTestQuote(testCustomerId);
    const request = await createPaymentRequestForQuote(quote.id);
    createdPaymentRequestIds.push(request.id);

    await cancelPaymentRequest(request.id);

    await expect(getPaymentRequestByToken(request.token)).rejects.toThrow(
      PaymentRequestCancelledError,
    );
  });
});

describe("setPaymentRequestInvoicePreference", () => {
  it("transitions to FISCAL_DATA_REQUIRED when invoice is required", async () => {
    const quote = await createTestQuote(testCustomerId);
    const request = await createPaymentRequestForQuote(quote.id);
    createdPaymentRequestIds.push(request.id);

    const updated = await setPaymentRequestInvoicePreference(request.token, {
      requiresInvoice: true,
    });

    expect(updated.requiresInvoice).toBe(true);
    expect(updated.status).toBe(PaymentRequestStatus.FISCAL_DATA_REQUIRED);
  }, 10_000);

  it("transitions to READY_TO_PAY when invoice is not required", async () => {
    const quote = await createTestQuote(testCustomerId, { taxEnabled: true });
    const request = await createPaymentRequestForQuote(quote.id);
    createdPaymentRequestIds.push(request.id);

    const updated = await setPaymentRequestInvoicePreference(request.token, {
      requiresInvoice: false,
    });

    expect(updated.requiresInvoice).toBe(false);
    expect(updated.status).toBe(PaymentRequestStatus.READY_TO_PAY);
  });
});

describe("database constraints", () => {
  it("rejects a customer-only payment request at the database level", async () => {
    await expect(
      prisma.paymentRequest.create({
        data: {
          token: `customer-only-${Date.now()}`,
          status: PaymentRequestStatus.PENDING,
          customerId: testCustomerId,
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        },
      }),
    ).rejects.toThrow(/violates check constraint/);
  });
});

describe("savePaymentRequestFiscalData", () => {
  it(
    "creates a customer fiscal profile and snapshots data into the request",
    async () => {
    const quote = await createTestQuote(testCustomerId, { taxEnabled: true });
    const request = await createPaymentRequestForQuote(quote.id);
    createdPaymentRequestIds.push(request.id);

    const fiscalData = {
      personType: "BUSINESS" as const,
      businessName: "Test Business S.A. de C.V.",
      taxId: "TEST123456789",
      taxRegime: "601",
      cfdiUse: "G03",
      zipCode: "01000",
      address: "Test Address 123",
      email: "test@example.com",
      phone: "5551234567",
    };

    const updated = await savePaymentRequestFiscalData(request.token, fiscalData);

    expect(updated.customerFiscalProfile).not.toBeNull();
    expect(updated.customerFiscalProfile?.personType).toBe(fiscalData.personType);
    expect(updated.customerFiscalProfile?.businessName).toBe(fiscalData.businessName);
    expect(updated.customerFiscalProfile?.taxId).toBe(fiscalData.taxId);
    expect(updated.customerFiscalProfile?.taxRegime).toBe(fiscalData.taxRegime);
    expect(updated.customerFiscalProfile?.cfdiUse).toBe(fiscalData.cfdiUse);
    expect(updated.fiscalSnapshot).toMatchObject({
      personType: fiscalData.personType,
      businessName: fiscalData.businessName,
      taxId: fiscalData.taxId,
      taxRegime: fiscalData.taxRegime,
      cfdiUse: fiscalData.cfdiUse,
      zipCode: fiscalData.zipCode,
      address: fiscalData.address,
      email: fiscalData.email,
      phone: fiscalData.phone,
    });
    expect(updated.status).toBe(PaymentRequestStatus.READY_TO_PAY);

    if (updated.customerFiscalProfile) {
      createdFiscalProfileIds.push(updated.customerFiscalProfile.id);
    }
  }, 10000);

  it("reuses an existing fiscal profile for the same customer and taxId", async () => {
    const quote = await createTestQuote(testCustomerId, { taxEnabled: true });
    const request = await createPaymentRequestForQuote(quote.id);
    createdPaymentRequestIds.push(request.id);

    const fiscalData = {
      personType: "INDIVIDUAL" as const,
      businessName: "First Name",
      taxId: "REUSE123",
    };

    const first = await savePaymentRequestFiscalData(request.token, fiscalData);
    if (first.customerFiscalProfile) {
      createdFiscalProfileIds.push(first.customerFiscalProfile.id);
    }

    await cancelPaymentRequest(request.id);

    const secondRequest = await createPaymentRequestForQuote(quote.id);
    createdPaymentRequestIds.push(secondRequest.id);

    const second = await savePaymentRequestFiscalData(secondRequest.token, {
      ...fiscalData,
      personType: "BUSINESS" as const,
      businessName: "Updated Name",
      taxRegime: "601",
    });

    expect(second.customerFiscalProfile?.id).toBe(first.customerFiscalProfile?.id);
    expect(second.customerFiscalProfile?.personType).toBe("BUSINESS");
    expect(second.customerFiscalProfile?.businessName).toBe("Updated Name");
    expect(second.customerFiscalProfile?.taxRegime).toBe("601");
  }, 10000);
});

describe("createPaymentSlug", () => {
  it("generates a slug with format P-{numberSuffix}-{8 base62} from a quote number", () => {
    const slug = createPaymentSlug("C-0726-03");

    // P replaces C: P-0726-03-XXXXXXXX
    expect(slug).toMatch(/^P-0726-03-[0-9A-Za-z]{8}$/);
  });

  it("generates a slug with format P-{numberSuffix}-{8 base62} from a work order number", () => {
    const slug = createPaymentSlug("T-0726-03");

    // P replaces T
    expect(slug).toMatch(/^P-0726-03-[0-9A-Za-z]{8}$/);
  });
});

describe("public lookup by stored slug", () => {
  it("getPaymentRequestByToken works with the new slug format", async () => {
    const quote = await createTestQuote(testCustomerId);
    const created = await createPaymentRequestForQuote(quote.id);
    createdPaymentRequestIds.push(created.id);

    // Lookup by the stored slug (which is in the new format)
    const request = await getPaymentRequestByToken(created.token);

    expect(request.id).toBe(created.id);
    expect(request.status).toBe(PaymentRequestStatus.VIEWED);
  });
});
});
