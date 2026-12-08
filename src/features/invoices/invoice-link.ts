import type { Prisma } from "@/generated/prisma/client";

export const INVOICE_MISMATCH_MESSAGE = "La factura elegida no pertenece a esta nota o está cancelada.";

/** True when the invoice is linked to the note and has not been cancelled. */
export async function isInvoiceOfNote(
  tx: Pick<Prisma.TransactionClient, "customerInvoiceNote">,
  invoiceId: string,
  payableNoteId: string,
): Promise<boolean> {
  const link = await tx.customerInvoiceNote.findFirst({
    where: { invoiceId, payableNoteId, invoice: { cancelledAt: null } },
    select: { invoiceId: true },
  });
  return link !== null;
}
