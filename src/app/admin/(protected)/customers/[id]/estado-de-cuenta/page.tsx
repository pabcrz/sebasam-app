import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isAdminRole, requireOperationalRole } from "@/lib/auth/session";
import { parseCustomerStatementParams } from "@/features/customers/customer-statement";
import { getCustomerDetailedStatement } from "@/features/customers/customer-statement-queries";
import { CustomerStatementView } from "@/features/customers/components/customer-statement-view";
import { recordPayableNotePaymentAction, recordPaymentAction } from "@/features/payments/actions";
import { getNoteInvoicing } from "@/features/invoices/queries";

type PageProps = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params, searchParams }: PageProps): Promise<Metadata> {
  const { id } = await params;
  const periodParams = parseCustomerStatementParams(await searchParams);
  const statement = await getCustomerDetailedStatement(id, periodParams);

  if (!statement) {
    return { title: "Estado de cuenta" };
  }

  const name = statement.customer.commercialName || statement.customer.name;
  return {
    title: `Estado de cuenta - ${name}`,
  };
}

export default async function CustomerStatementPage({ params, searchParams }: PageProps) {
  const { profile } = await requireOperationalRole();
  const { id } = await params;
  const periodParams = parseCustomerStatementParams(await searchParams);
  const statement = await getCustomerDetailedStatement(id, periodParams);

  if (!statement) {
    notFound();
  }

  const noteIds = statement.notes.flatMap((note) => (note.payableNoteId ? [note.payableNoteId] : []));
  const invoicings = Array.from((await getNoteInvoicing(noteIds)).values());

  return (
    <CustomerStatementView
      statement={statement}
      invoicings={invoicings}
      {...(isAdminRole(profile.role) ? { recordPaymentAction, recordSalePaymentAction: recordPayableNotePaymentAction } : {})}
    />
  );
}
