import type { Metadata } from "next";
import Link from "next/link";
import { Button, Input, PageHeader, StatTile } from "@/components/ui";
import { InvoicesTabs } from "@/features/invoices/components/invoices-tabs";
import { formatCents } from "@/features/quotes/lib/format";
import { SupplierInvoiceList } from "@/features/supplier-invoices/components/supplier-invoice-list";
import { SupplierInvoiceUploadDialog } from "@/features/supplier-invoices/components/supplier-invoice-upload-dialog";
import { listSupplierInvoices, type SupplierInvoiceListStatus } from "@/features/supplier-invoices/queries";

export const metadata: Metadata = { title: "Facturas de proveedores" };

const PATH = "/admin/facturas/proveedores";
const FILTERS: Array<{ status: SupplierInvoiceListStatus; label: string }> = [
  { status: "all", label: "Todas" },
  { status: "pending", label: "Pendientes" },
  { status: "partial", label: "Parciales" },
  { status: "paid", label: "Pagadas" },
  { status: "overdue", label: "Vencidas" },
];

function first(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

function href(state: { status: SupplierInvoiceListStatus; q?: string; page?: number }) {
  const params = new URLSearchParams();
  if (state.status !== "all") params.set("status", state.status);
  if (state.q) params.set("q", state.q);
  if (state.page && state.page > 1) params.set("page", String(state.page));
  const query = params.toString();
  return `${PATH}${query ? `?${query}` : ""}`;
}

export default async function ProveedoresPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const raw = await searchParams;
  const status = FILTERS.find((filter) => filter.status === first(raw.status))?.status ?? "all";
  const q = first(raw.q)?.trim() || undefined;
  const page = Math.max(1, Math.floor(Number(first(raw.page))) || 1);

  const result = await listSupplierInvoices({ status, search: q, page });

  return (
    <section className="mx-auto grid w-full max-w-6xl gap-4 px-4 py-6 md:gap-6 md:px-6 md:py-10">
      <PageHeader title="Facturas" subtitle="Lo que se debe a proveedores" primaryAction={<SupplierInvoiceUploadDialog />} />
      <InvoicesTabs active="proveedores" />

      <StatTile
        label="Por pagar"
        value={formatCents(result.pendingCents)}
        tone="warning"
        info="Saldo de las facturas de proveedores con los filtros elegidos."
      />

      {result.bySupplier.length > 0 ? (
        <ul aria-label="Lo que se debe por proveedor" className="grid gap-1 text-sm sm:grid-cols-2 lg:grid-cols-3">
          {result.bySupplier.map((balance) => (
            <li
              key={balance.supplierId}
              className="flex justify-between gap-2 rounded-[var(--radius-sm)] border border-[var(--color-border-light)] px-3 py-2"
            >
              <span>{balance.supplierName}</span>
              <span className="font-medium">{formatCents(balance.pendingCents)}</span>
            </li>
          ))}
        </ul>
      ) : null}

      <nav aria-label="Estado de la factura" className="flex flex-wrap gap-2">
        {FILTERS.map((filter) => (
          <Button key={filter.status} asChild size="sm" variant={filter.status === status ? "primary" : "outline"}>
            <Link href={href({ status: filter.status, q })} aria-current={filter.status === status ? "page" : undefined}>
              {filter.label}
            </Link>
          </Button>
        ))}
      </nav>

      <form method="get" action={PATH} className="flex gap-2">
        {status !== "all" ? <input type="hidden" name="status" value={status} /> : null}
        <Input type="search" name="q" defaultValue={q ?? ""} placeholder="Proveedor o folio" aria-label="Buscar facturas" />
        <Button type="submit" variant="outline">Buscar</Button>
      </form>

      <SupplierInvoiceList
        rows={result.rows}
        emptyMessage={status === "all" && !q ? "Aún no hay facturas de proveedores." : "No hay facturas con estos filtros."}
      />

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
