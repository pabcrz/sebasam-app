import type { ExpenseCategory } from "@/generated/prisma/client";
import { pesosTextToCents } from "@/features/balance/expenses/schemas";
import type { SupplierPaymentInput } from "./domain";

/** Reads the payment fields of a form. The domain validates them; an unreadable amount comes out as NaN. */
export function paymentFromForm(form: FormData): SupplierPaymentInput {
  const text = (key: string) => {
    const value = form.get(key);
    return typeof value === "string" ? value : "";
  };
  return {
    amountCents: pesosTextToCents(text("amount")),
    spentAt: text("spentAt"),
    paymentMethod: (text("paymentMethod") || null) as SupplierPaymentInput["paymentMethod"],
    category: (text("category") || undefined) as ExpenseCategory | undefined,
  };
}
