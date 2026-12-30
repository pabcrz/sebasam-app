import { getPayableNoteReadModel } from "@/features/payable-notes/domain";
import { prisma } from "@/lib/prisma";
import { parseCfdi, type ParsedCfdi } from "./cfdi";
import { storeInvoiceFile } from "./storage";
import { summarizeNoteInvoicing } from "./status";

export class InvoiceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvoiceError";
  }
}

export function businessRfcs() {
  return (process.env.BUSINESS_RFCS ?? "")
    .split(",")
    .map((rfc) => rfc.trim().toUpperCase())
    .filter(Boolean);
}

/** Checks the XML against the note and the business. Throws InvoiceError or CfdiError; returns warnings that do not block. */
async function validate(input: { payableNoteId: string; xml: Uint8Array }) {
  const cfdi = parseCfdi(new TextDecoder().decode(input.xml));

  const note = await getPayableNoteReadModel(prisma, input.payableNoteId);
  if (note.status !== "ISSUED") {
    throw new InvoiceError("Solo se pueden facturar notas con cuenta por cobrar vigente.");
  }
  const extra = await prisma.payableNote.findUnique({
    where: { id: input.payableNoteId },
    select: {
      taxCents: true,
      requiresInvoice: true,
      quote: { select: { taxCents: true } },
      customer: { select: { fiscalProfiles: { select: { taxId: true } } } },
      invoiceLinks: {
        select: {
          amountCents: true,
          invoice: { select: { id: true, issuedAt: true, series: true, folio: true, withheldCents: true, cancelledAt: true } },
        },
      },
    },
  });
  const hasTax = Number(extra?.quote?.taxCents ?? extra?.taxCents ?? 0) > 0;
  if (!hasTax) {
    throw new InvoiceError('La nota no incluye IVA. Usa "Corregir nota" para agregarlo antes de facturar.');
  }

  const rfcs = businessRfcs();
  if (rfcs.length === 0) throw new InvoiceError("Falta configurar los RFC del negocio.");
  if (!rfcs.includes(cfdi.issuerRfc)) throw new InvoiceError("El RFC emisor no pertenece al negocio.");

  const existing = await prisma.customerInvoice.findUnique({
    where: { uuid: cfdi.uuid },
    select: { id: true, cancelledAt: true, notes: { select: { payableNote: { select: { referenceNumber: true } } } } },
  });
  if (existing && !existing.cancelledAt) {
    const reference = existing.notes[0]?.payableNote.referenceNumber;
    throw new InvoiceError(
      reference ? `Esta factura ya está registrada en la nota ${reference}.` : "Esta factura ya está registrada.",
    );
  }

  const warnings: string[] = [];
  const profiles = (extra?.customer?.fiscalProfiles ?? []).map((profile) => profile.taxId.toUpperCase());
  if (profiles.length > 0 && !profiles.includes(cfdi.receiverRfc)) {
    warnings.push("El RFC receptor no coincide con los datos fiscales del cliente.");
  }

  const current = (extra?.invoiceLinks ?? []).map(({ amountCents, invoice }) => ({ ...invoice, linkCents: amountCents }));
  const summary = summarizeNoteInvoicing({
    noteTotalCents: note.totalCents,
    hasTax,
    requiresInvoice: true,
    invoices: [
      ...current,
      {
        id: existing?.id ?? "new",
        issuedAt: cfdi.issuedAt,
        series: cfdi.series,
        folio: cfdi.folio,
        linkCents: cfdi.totalCents,
        withheldCents: cfdi.withheldCents,
        cancelledAt: null,
      },
    ],
  });
  warnings.push(...summary.warnings);

  return { cfdi, warnings, reactivateId: existing?.id ?? null };
}

/** Reads the XML and says what registering it would do. Stores nothing. */
export async function previewInvoice(input: { payableNoteId: string; xml: Uint8Array }): Promise<{ cfdi: ParsedCfdi; warnings: string[] }> {
  const { cfdi, warnings } = await validate(input);
  return { cfdi, warnings };
}

export async function registerInvoice(input: {
  payableNoteId: string;
  xml: Uint8Array;
  pdf?: Uint8Array;
  actorId?: string;
}): Promise<{ invoiceId: string }> {
  const { cfdi, reactivateId } = await validate(input);

  const xmlPath = await storeInvoiceFile(input.xml, "xml");
  const pdfPath = input.pdf ? await storeInvoiceFile(input.pdf, "pdf") : null;
  const link = { payableNoteId: input.payableNoteId, amountCents: cfdi.totalCents };
  const data = {
    uuid: cfdi.uuid,
    series: cfdi.series,
    folio: cfdi.folio,
    issuedAt: cfdi.issuedAt,
    issuerRfc: cfdi.issuerRfc,
    receiverRfc: cfdi.receiverRfc,
    receiverName: cfdi.receiverName,
    subtotalCents: cfdi.subtotalCents,
    totalCents: cfdi.totalCents,
    withheldCents: cfdi.withheldCents,
    paymentMethod: cfdi.paymentMethod,
    xmlPath,
    pdfPath,
    uploadedById: input.actorId ?? null,
  };

  try {
    return await prisma.$transaction(async (tx) => {
      const invoice = reactivateId
        ? await tx.customerInvoice.update({
            where: { id: reactivateId },
            data: { ...data, cancelledAt: null, notes: { deleteMany: {}, create: link } },
          })
        : await tx.customerInvoice.create({ data: { ...data, notes: { create: link } } });
      await tx.payableNote.update({ where: { id: input.payableNoteId }, data: { requiresInvoice: true } });
      return { invoiceId: invoice.id };
    });
  } catch (error) {
    if ((error as { code?: string }).code === "P2002") throw new InvoiceError("Esta factura ya está registrada.");
    throw error;
  }
}

export async function cancelInvoice(invoiceId: string) {
  const { count } = await prisma.customerInvoice.updateMany({
    where: { id: invoiceId, cancelledAt: null },
    data: { cancelledAt: new Date() },
  });
  if (count === 0) throw new InvoiceError("La factura no existe o ya está cancelada.");
}

export async function setNoteRequiresInvoice(payableNoteId: string, value: boolean) {
  await prisma.payableNote.update({ where: { id: payableNoteId }, data: { requiresInvoice: value } });
}
