import type { ExpenseCategory, Prisma } from "@/generated/prisma/client";
import { categoryShareFor } from "@/features/balance/expenses/category-shares";
import { expenseInputSchema } from "@/features/balance/expenses/schemas";
import { parseCfdi, type ParsedCfdi } from "@/features/invoices/cfdi";
import { businessRfcs } from "@/features/invoices/domain";
import { INVOICE_TOLERANCE_CENTS } from "@/features/invoices/status";
import { storeInvoiceFile } from "@/features/invoices/storage";
import { formatCents } from "@/features/quotes/lib/format";
import { prisma } from "@/lib/prisma";
import { supplierInvoiceCoverage } from "./status";

export class SupplierInvoiceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SupplierInvoiceError";
  }
}

export type SupplierPaymentInput = {
  amountCents: number;
  spentAt: string;
  paymentMethod: "CASH" | "TRANSFER" | "CARD" | null;
  category?: ExpenseCategory;
};

const DUPLICATE = "Esta factura ya está registrada.";
const NO_CATEGORY = "Elige una categoría para registrar el pago.";

const paymentSchema = expenseInputSchema
  .pick({ spentAt: true, amountCents: true, paymentMethod: true })
  .extend({ category: expenseInputSchema.shape.category.optional() });

type Client = typeof prisma | Prisma.TransactionClient;
type Supplier = { id: string; name: string; category: ExpenseCategory | null };

function parsePayment(payment: SupplierPaymentInput) {
  if (!Number.isFinite(payment.amountCents)) throw new SupplierInvoiceError("Monto inválido");
  const parsed = paymentSchema.safeParse(payment);
  if (!parsed.success) throw new SupplierInvoiceError(parsed.error.issues[0].message);
  return parsed.data;
}

function calendarDate(value: string) {
  const parsed = expenseInputSchema.shape.spentAt.safeParse(value);
  if (!parsed.success) throw new SupplierInvoiceError("Fecha inválida");
  return new Date(`${parsed.data}T00:00:00.000Z`);
}

/** What the active expenses linked to an invoice add up to. */
async function paidSoFar(client: Client, invoiceId: string) {
  const { _sum } = await client.expense.aggregate({ where: { supplierInvoiceId: invoiceId, deletedAt: null }, _sum: { amountCents: true } });
  return _sum.amountCents ?? 0;
}

const ALREADY_PAID = "Esta factura ya está pagada; no registres otro pago.";
const DAY = 86_400_000;

/**
 * An invoiced expense of the same amount that pays no invoice yet, from this supplier or near its date:
 * most likely this purchase already captured in Gastos, so paying it again would count the cost twice.
 */
async function similarExpense(cfdi: ParsedCfdi, supplierId: string | undefined) {
  const issued = cfdi.issuedAt.getTime();
  return prisma.expense.findFirst({
    where: {
      deletedAt: null,
      supplierInvoiceId: null,
      invoiceStatus: "INVOICED",
      amountCents: { gte: cfdi.totalCents - INVOICE_TOLERANCE_CENTS, lte: cfdi.totalCents + INVOICE_TOLERANCE_CENTS },
      OR: [...(supplierId ? [{ supplierId }] : []), { spentAt: { gte: new Date(issued - 15 * DAY), lte: new Date(issued + 60 * DAY) } }],
    },
    orderBy: { spentAt: "desc" },
    select: { amountCents: true, spentAt: true },
  });
}

/** Checks the XML against the business. Throws SupplierInvoiceError or CfdiError. */
async function validate(xml: Uint8Array) {
  const cfdi = parseCfdi(new TextDecoder().decode(xml));

  const rfcs = businessRfcs();
  if (rfcs.length === 0) throw new SupplierInvoiceError("Falta configurar los RFC del negocio.");
  // Checked before the receiver so a customer invoice uploaded here says what it is.
  if (rfcs.includes(cfdi.issuerRfc)) {
    throw new SupplierInvoiceError("Este RFC emisor es del negocio: es una factura de cliente, no de proveedor.");
  }
  if (!rfcs.includes(cfdi.receiverRfc)) throw new SupplierInvoiceError("El RFC receptor no pertenece al negocio.");

  const existing = await prisma.supplierInvoice.findUnique({ where: { uuid: cfdi.uuid }, select: { id: true, cancelledAt: true } });
  if (existing && !existing.cancelledAt) throw new SupplierInvoiceError(DUPLICATE);

  return { cfdi, reactivateId: existing?.id ?? null, paidCents: existing ? await paidSoFar(prisma, existing.id) : 0 };
}

/** Names longer than the expense form accepts would block editing the linked expense. */
const supplierName = (cfdi: ParsedCfdi) => (cfdi.issuerName ?? cfdi.issuerRfc).slice(0, 120);

/** The supplier with this RFC, or the one known only by the same name. */
async function findSupplier(client: Client, cfdi: ParsedCfdi) {
  const select = { id: true, name: true, category: true, rfc: true } as const;
  const byRfc = await client.expenseSupplier.findUnique({ where: { rfc: cfdi.issuerRfc }, select });
  if (byRfc) return byRfc;
  const byName = await client.expenseSupplier.findUnique({ where: { name: supplierName(cfdi) }, select });
  return byName && !byName.rfc ? byName : null;
}

async function resolveSupplier(tx: Prisma.TransactionClient, cfdi: ParsedCfdi): Promise<Supplier> {
  const found = await findSupplier(tx, cfdi);
  if (found) {
    if (!found.rfc) await tx.expenseSupplier.update({ where: { id: found.id }, data: { rfc: cfdi.issuerRfc } });
    return found;
  }
  const name = supplierName(cfdi);
  const taken = await tx.expenseSupplier.findUnique({ where: { name }, select: { id: true } });
  return tx.expenseSupplier.create({
    data: { name: taken ? `${name.slice(0, 105)} ${cfdi.issuerRfc}` : name, rfc: cfdi.issuerRfc, usuallyInvoiced: true },
  });
}

/** The money leaves as a normal expense, so Balance counts it once, on the day it is paid. */
async function createPayment(
  tx: Prisma.TransactionClient,
  input: { invoiceId: string; supplier: Supplier; payment: ReturnType<typeof parsePayment>; actorId?: string },
) {
  const { invoiceId, supplier, payment, actorId } = input;
  const category = payment.category ?? supplier.category;
  if (!category) throw new SupplierInvoiceError(NO_CATEGORY);
  if (!supplier.category) await tx.expenseSupplier.update({ where: { id: supplier.id }, data: { category } });

  return tx.expense.create({
    data: {
      spentAt: new Date(`${payment.spentAt}T00:00:00.000Z`),
      amountCents: payment.amountCents,
      category,
      invoiceStatus: "INVOICED",
      paymentMethod: payment.paymentMethod,
      supplier: supplier.name,
      supplierId: supplier.id,
      supplierInvoiceId: invoiceId,
      partsSharePercent: await categoryShareFor(tx, category),
      createdById: actorId ?? null,
    },
    select: { id: true },
  });
}

/** Reads the XML and says what registering it would do. Stores nothing. */
export async function previewSupplierInvoice(input: { xml: Uint8Array }): Promise<{
  cfdi: ParsedCfdi;
  supplierName: string;
  knownCategory: ExpenseCategory | null;
  paidCents: number;
  warnings: string[];
}> {
  const { cfdi, reactivateId, paidCents } = await validate(input.xml);
  const supplier = await findSupplier(prisma, cfdi);

  const warnings: string[] = [];
  if (reactivateId) warnings.push("Esta factura estaba cancelada; se volverá a activar.");
  if (paidCents > 0) warnings.push(`Esta factura ya tiene ${formatCents(paidCents)} pagados.`);
  const similar = await similarExpense(cfdi, supplier?.id);
  if (similar) {
    const date = new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(similar.spentAt);
    warnings.push(
      `En Gastos ya hay un gasto con factura de ${formatCents(similar.amountCents)} del ${date}. Si es esta compra, bórralo ahí y registra el pago desde esta factura para no contarlo dos veces.`,
    );
  }

  return {
    cfdi,
    supplierName: supplier?.name ?? supplierName(cfdi),
    knownCategory: supplier?.category ?? null,
    paidCents,
    warnings,
  };
}

export async function registerSupplierInvoice(input: {
  xml: Uint8Array;
  pdf?: Uint8Array;
  dueDate?: string | null;
  payment?: SupplierPaymentInput;
  actorId?: string;
}): Promise<{ invoiceId: string }> {
  const { cfdi, reactivateId, paidCents } = await validate(input.xml);

  // Everything that can be refused is checked before any file is stored.
  const dueDate = input.dueDate ? calendarDate(input.dueDate) : null;
  const payment = input.payment ? parsePayment(input.payment) : null;
  if (payment && supplierInvoiceCoverage(cfdi.totalCents, paidCents).status === "PAID") throw new SupplierInvoiceError(ALREADY_PAID);
  if (payment && !payment.category && !(await findSupplier(prisma, cfdi))?.category) throw new SupplierInvoiceError(NO_CATEGORY);

  const xmlPath = await storeInvoiceFile(input.xml, "xml", "supplier-invoices");
  const pdfPath = input.pdf ? await storeInvoiceFile(input.pdf, "pdf", "supplier-invoices") : null;
  const lines = cfdi.lines.map((line, sortOrder) => ({ ...line, sortOrder }));

  try {
    return await prisma.$transaction(async (tx) => {
      const supplier = await resolveSupplier(tx, cfdi);
      const data = {
        uuid: cfdi.uuid,
        series: cfdi.series,
        folio: cfdi.folio,
        issuedAt: cfdi.issuedAt,
        supplierId: supplier.id,
        issuerRfc: cfdi.issuerRfc,
        issuerName: cfdi.issuerName,
        subtotalCents: cfdi.subtotalCents,
        totalCents: cfdi.totalCents,
        withheldCents: cfdi.withheldCents,
        paymentMethod: cfdi.paymentMethod,
        dueDate,
        xmlPath,
        pdfPath,
        uploadedById: input.actorId ?? null,
      };
      const invoice = reactivateId
        ? await tx.supplierInvoice.update({
            // Fails if someone else reactivated it first.
            where: { id: reactivateId, cancelledAt: { not: null } },
            data: { ...data, cancelledAt: null, lines: { deleteMany: {}, create: lines } },
          })
        : await tx.supplierInvoice.create({ data: { ...data, lines: { create: lines } } });
      // Checked again inside the transaction: the row just written is locked, so no payment can slip in.
      if (payment && reactivateId && (await paidSoFar(tx, invoice.id)) !== paidCents) throw new SupplierInvoiceError(ALREADY_PAID);
      if (payment) await createPayment(tx, { invoiceId: invoice.id, supplier, payment, actorId: input.actorId });
      return { invoiceId: invoice.id };
    });
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "P2002" || code === "P2025") throw new SupplierInvoiceError(DUPLICATE);
    throw error;
  }
}

/**
 * `expectedPaidCents` is what had been paid when the person opened the dialog. If it moved (a retry after a lost
 * response, another person), nothing is recorded: a repeated payment would be invisible, the invoice already shows paid.
 */
export async function paySupplierInvoice(
  input: SupplierPaymentInput & { invoiceId: string; expectedPaidCents: number; actorId?: string },
): Promise<{ expenseId: string }> {
  const payment = parsePayment(input);

  const expense = await prisma.$transaction(async (tx) => {
    // Payments of one invoice take turns, so two at once cannot both see the old paid amount.
    await tx.$queryRaw`SELECT "id" FROM "SupplierInvoice" WHERE "id" = ${input.invoiceId} FOR UPDATE`;
    const invoice = await tx.supplierInvoice.findUnique({
      where: { id: input.invoiceId },
      select: { id: true, cancelledAt: true, supplier: { select: { id: true, name: true, category: true } } },
    });
    if (!invoice) throw new SupplierInvoiceError("La factura no existe.");
    if (invoice.cancelledAt) throw new SupplierInvoiceError("La factura está cancelada.");
    if ((await paidSoFar(tx, invoice.id)) !== input.expectedPaidCents) {
      throw new SupplierInvoiceError("El saldo de esta factura cambió; actualiza la página.");
    }
    return createPayment(tx, { invoiceId: invoice.id, supplier: invoice.supplier, payment, actorId: input.actorId });
  });
  return { expenseId: expense.id };
}

export async function cancelSupplierInvoice(invoiceId: string) {
  const { count } = await prisma.supplierInvoice.updateMany({
    where: { id: invoiceId, cancelledAt: null },
    data: { cancelledAt: new Date() },
  });
  if (count === 0) throw new SupplierInvoiceError("La factura no existe o ya está cancelada.");
}
