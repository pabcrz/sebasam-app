"use server";

import { revalidatePath } from "next/cache";
import { requireOperationalRole } from "@/lib/auth/session";
import { cancelInvoice, setNoteRequiresInvoice } from "./domain";

function refresh() {
  revalidatePath("/admin/notas");
  revalidatePath("/admin/facturas");
}

export async function cancelInvoiceAction(invoiceId: string) {
  await requireOperationalRole();
  await cancelInvoice(invoiceId);
  refresh();
}

export async function setRequiresInvoiceAction(payableNoteId: string, value: boolean) {
  await requireOperationalRole();
  await setNoteRequiresInvoice(payableNoteId, value);
  refresh();
}
