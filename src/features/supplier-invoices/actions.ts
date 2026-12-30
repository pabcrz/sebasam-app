"use server";

import { revalidatePath } from "next/cache";
import { requireExpenseRole } from "@/lib/auth/session";
import { cancelSupplierInvoice, paySupplierInvoice, SupplierInvoiceError } from "./domain";
import { paymentFromForm } from "./payment-form";

function refresh() {
  revalidatePath("/admin/facturas/proveedores");
  revalidatePath("/admin/balance");
}

export async function cancelSupplierInvoiceAction(invoiceId: string) {
  await requireExpenseRole();
  await cancelSupplierInvoice(invoiceId);
  refresh();
}

/** The message is returned, not thrown: production hides thrown messages and the dialog has to show it. */
export async function paySupplierInvoiceAction(invoiceId: string, formData: FormData): Promise<{ error?: string }> {
  const { profile } = await requireExpenseRole();
  const paid = formData.get("paidCents");
  // A missing value must not read as zero paid.
  const expectedPaidCents = typeof paid === "string" && paid !== "" ? Number(paid) : Number.NaN;
  try {
    await paySupplierInvoice({ invoiceId, ...paymentFromForm(formData), expectedPaidCents, actorId: profile.id });
  } catch (error) {
    if (error instanceof SupplierInvoiceError) return { error: error.message };
    throw error;
  }
  refresh();
  return {};
}
