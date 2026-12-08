import type { Metadata } from "next";
import Link from "next/link";
import {
  approveQuoteAndCreateWorkOrderFromForm,
  cancelQuoteFromForm,
  getOrCreateSharedQuoteAction,
  publishSharedQuote,
  authorizeQuoteAction,
  correctQuoteDecisionAction,
  duplicateQuoteFromForm,
  deleteQuoteFromForm,
  createQuoteFromWorkspace,
  updateDraftQuoteFromWorkspace,
  archiveQuote,
  restoreArchivedQuote,
} from "@/features/quotes/actions";
import { createOrReuseCustomerForQuote, searchCustomersForQuote } from "@/features/customers/actions";
import { countQuotesByStatus, listPaginatedQuotes } from "@/features/quotes/queries";
import { listCustomers } from "@/features/customers/queries";
import { getOrCreatePaymentRequestForQuote } from "@/features/payment-requests/actions";
import { getPaymentSettings } from "@/features/payment-settings/domain";
import { parseOperationalQuoteParams, quotesHref } from "@/features/quotes/quote-filter-model";
import { QuoteListCard } from "@/features/quotes/components/quote-mobile-card";
import { QuotePageToasts } from "@/features/quotes/components/quote-page-toasts";
import { QuoteFilters } from "@/features/quotes/components/quote-filters";
import { QuoteBuilderDialog } from "@/features/quotes/components/quote-builder-dialog";
import { Button, CardPanelProvider, Icon, PageHeader } from "@/components/ui";
import {
  quoteStatusLabels,
  quoteStatusBadgeVariant,
} from "@/features/quotes/lib/status";
import { filterPaymentRequestDialogBankAccounts } from "@/features/quotes/lib/payment-request-dialog-context";
import {
  createAndAssignWorkOrderAction,
  completeWorkOrderAction,
  convertQuoteToNoteOperationAction,
  rollbackWorkOrderAction,
} from "@/features/work-orders/actions";

import { listActiveWorkers } from "@/features/work-orders/queries";
import { countQuotesForFilters } from "@/features/quotes/count-actions";

export const metadata: Metadata = {
  title: "Cotizaciones",
};

type QuotesPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function QuotesPage({ searchParams }: QuotesPageProps) {
  const params = await searchParams;
  let filters: ReturnType<typeof parseOperationalQuoteParams>;
  try {
    filters = parseOperationalQuoteParams(params);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    const customers = await listCustomers();
    return (
      <section className="mx-auto grid w-full max-w-6xl gap-4 px-4 py-6 md:px-6 md:py-10">
        <PageHeader title="Cotizaciones" />
        <QuoteFilters
          customers={customers}
          filters={parseOperationalQuoteParams({ ...params, dateFrom: undefined, dateTo: undefined })}
          rejectedDateRange={{ from: String(params.dateFrom ?? ""), to: String(params.dateTo ?? "") }}
        />
      </section>
    );
  }
  const hasFilters = quotesHref({ ...filters, page: 1 }) !== "/admin/quotes";
  const quoteListOptions = { operationalQueue: "quotes", operationalFilters: true } as const;
  const [customers, quotePage, statusCounts, paymentSettings, workers] = await Promise.all([
    listCustomers(),
    listPaginatedQuotes(params, quoteListOptions),
    countQuotesByStatus(params, quoteListOptions),
    getPaymentSettings(),
    listActiveWorkers(),
  ]);
  const { quotes, page, hasNextPage } = quotePage;
  const eligiblePaymentRequestBankAccounts = filterPaymentRequestDialogBankAccounts(paymentSettings.bankAccounts);

  return (
    <section className="side-panel-page mx-auto grid w-full max-w-6xl gap-4 px-4 py-6 md:gap-6 md:px-6 md:py-10">
      <PageHeader
        title="Cotizaciones"
        noWrap
        secondaryActions={
          <Button asChild variant="outline" size="icon" aria-label="Archivo y papelera">
            <Link href="/admin/quotes/retention">
              <Icon name="history" className="h-4 w-4" aria-hidden="true" />
            </Link>
          </Button>
        }
        primaryAction={
          <QuoteBuilderDialog
            customers={customers}
            createAction={createQuoteFromWorkspace}
            createCustomerAction={createOrReuseCustomerForQuote}
            searchCustomersAction={searchCustomersForQuote}
            triggerLabel="Nueva"
            triggerAriaLabel="Nueva cotización"
          />
        }
      />
      <QuotePageToasts />

      <section aria-labelledby="recent-quotes-heading" className="grid min-w-0 gap-4">
        <h2 id="recent-quotes-heading" className="sr-only">Cotizaciones recientes</h2>
        <QuoteFilters filters={filters} customers={customers} statusCounts={statusCounts} countResultsAction={countQuotesForFilters} />

      <CardPanelProvider>
      <div className="grid gap-3 lg:auto-rows-fr lg:grid-cols-[repeat(auto-fill,minmax(20rem,1fr))]">
        {quotes.map((quote) => (
          <QuoteListCard
            key={quote.id}
            quote={quote}
            quoteStatusLabels={quoteStatusLabels}
            quoteStatusBadgeVariant={quoteStatusBadgeVariant}
            approveAction={approveQuoteAndCreateWorkOrderFromForm}
            cancelAction={cancelQuoteFromForm}
            shareAction={(quote.status === "DRAFT" ? publishSharedQuote : getOrCreateSharedQuoteAction).bind(null, quote.id)}
            authorizeAction={authorizeQuoteAction.bind(null, quote.id)}
            correctDecisionAction={correctQuoteDecisionAction}
            paymentRequestAction={getOrCreatePaymentRequestForQuote.bind(null, quote.id)}
            paymentRequestBankAccounts={eligiblePaymentRequestBankAccounts}
            duplicateAction={duplicateQuoteFromForm}
            deleteAction={deleteQuoteFromForm}
            archiveAction={archiveQuote.bind(null, quote.id)}
            restoreAction={restoreArchivedQuote.bind(null, quote.id)}
            customers={customers}
            saveAction={updateDraftQuoteFromWorkspace.bind(null, quote.id)}
            searchCustomersAction={searchCustomersForQuote}
            workers={workers}
            workOrderActions={{
              convert: convertQuoteToNoteOperationAction,
              assign: createAndAssignWorkOrderAction.bind(null, quote.id),
              complete: completeWorkOrderAction,
              rollback: rollbackWorkOrderAction,
            }}

          />
        ))}
        {quotes.length === 0 ? (
          <div className="py-8 text-center">
            <p className="text-sm text-[var(--color-text-muted)]">
              No se encontraron cotizaciones.
            </p>
            {hasFilters ? (
              <p className="mt-2 text-sm text-[var(--color-text-muted)]">
                <Link href="/admin/quotes" className="text-[var(--color-primary)] hover:underline">
                  Limpiar filtros
                </Link>{" "}
                o crea una nueva cotización.
              </p>
            ) : (
              <p className="mt-2 text-sm text-[var(--color-text-muted)]">
                Crea una nueva cotización para comenzar.
              </p>
            )}
          </div>
        ) : null}
      </div>
      </CardPanelProvider>
      {quotes.length > 0 || page > 1 ? (
        <nav aria-label="Paginación de cotizaciones" className="mt-6 flex items-center justify-between gap-3">
          {page > 1 ? (
            <Link href={quotesHref({ ...filters, page: page - 1 })} className="rounded-[var(--radius-sm)] border border-[var(--color-border-light)] px-3 py-2 text-sm font-medium text-[var(--color-text-main)] hover:bg-[var(--color-bg-soft)]">
              Anterior
            </Link>
          ) : (
            <button type="button" disabled className="rounded-[var(--radius-sm)] border border-[var(--color-border-light)] px-3 py-2 text-sm font-medium text-[var(--color-text-muted)] disabled:cursor-not-allowed disabled:opacity-60">
              Anterior
            </button>
          )}
          <span aria-live="polite" className="text-sm text-[var(--color-text-muted)]">Página {page}</span>
          {hasNextPage ? (
            <Link href={quotesHref({ ...filters, page: page + 1 })} className="rounded-[var(--radius-sm)] border border-[var(--color-border-light)] px-3 py-2 text-sm font-medium text-[var(--color-text-main)] hover:bg-[var(--color-bg-soft)]">
              Siguiente
            </Link>
          ) : (
            <button type="button" disabled className="rounded-[var(--radius-sm)] border border-[var(--color-border-light)] px-3 py-2 text-sm font-medium text-[var(--color-text-muted)] disabled:cursor-not-allowed disabled:opacity-60">
              Siguiente
            </button>
          )}
        </nav>
      ) : null}
      </section>

    </section>
  );
}
