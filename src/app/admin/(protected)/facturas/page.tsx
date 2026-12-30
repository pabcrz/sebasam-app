import type { Metadata } from "next";
import Link from "next/link";
import { Button, Input, PageHeader, StatTile } from "@/components/ui";
import { InvoiceList } from "@/features/invoices/components/invoice-list";
import { InvoicesTabs } from "@/features/invoices/components/invoices-tabs";
import { listInvoicing, type InvoiceListStatus } from "@/features/invoices/queries";
import { formatCents } from "@/features/quotes/lib/format";

export const metadata: Metadata = { title: "Facturas" };

const FILTERS: Array<{ status: InvoiceListStatus; label: string }> = [
  { status: "all", label: "Todas" },
  { status: "to-invoice", label: "Por facturar" },
  { status: "pending", label: "Pendientes" },
  { status: "partial", label: "Parciales" },
  { status: "paid", label: "Pagadas" },
];

function first(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

function href(state: { status: InvoiceListStatus; q?: string; page?: number }) {
  const params = new URLSearchParams();
  if (state.status !== "all") params.set("status", state.status);
  if (state.q) params.set("q", state.q);
  if (state.page && state.page > 1) params.set("page", String(state.page));
  const query = params.toString();
  return `/admin/facturas${query ? `?${query}` : ""}`;
}

export default async function FacturasPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const raw = await searchParams;
  const status = FILTERS.find((filter) => filter.status === first(raw.status))?.status ?? "all";
  const q = first(raw.q)?.trim() || undefined;
  const page = Math.max(1, Math.floor(Number(first(raw.page))) || 1);

  const result = await listInvoicing({ status, search: q, page });

  return (
    <section className="mx-auto grid w-full max-w-6xl gap-4 px-4 py-6 md:gap-6 md:px-6 md:py-10">
      <PageHeader title="Facturas" subtitle="Lo facturado y su cobro" />
      <InvoicesTabs active="clientes" />

      <StatTile
        label="Por cobrar facturado"
        value={formatCents(result.pendingCents)}
        tone="warning"
        info="Saldo de las facturas pendientes o parciales con los filtros elegidos."
      />

      <nav aria-label="Estado de la factura" className="flex flex-wrap gap-2">
        {FILTERS.map((filter) => (
          <Button
            key={filter.status}
            asChild
            size="sm"
            variant={filter.status === status ? "primary" : "outline"}
          >
            <Link href={href({ status: filter.status, q })} aria-current={filter.status === status ? "page" : undefined}>
              {filter.label}
            </Link>
          </Button>
        ))}
      </nav>

      <form method="get" action="/admin/facturas" className="flex gap-2">
        {status !== "all" ? <input type="hidden" name="status" value={status} /> : null}
        <Input type="search" name="q" defaultValue={q ?? ""} placeholder="Cliente, folio o nota" aria-label="Buscar facturas" />
        <Button type="submit" variant="outline">Buscar</Button>
      </form>

      <InvoiceList rows={result.rows} />

      <div className="flex justify-between gap-3">
        {result.page > 1 ? (
          <Button asChild variant="outline" size="sm"><Link href={href({ status, q, page: result.page - 1 })}>Página anterior</Link></Button>
        ) : <span />}
        {result.hasNextPage ? (
          <Button asChild variant="outline" size="sm"><Link href={href({ status, q, page: result.page + 1 })}>Página siguiente</Link></Button>
        ) : null}
      </div>
    </section>
  );
}
