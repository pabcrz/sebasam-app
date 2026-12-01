import Link from "next/link";
import { Badge, type BadgeVariant } from "@/components/ui";
import { formatCents } from "@/features/quotes/lib/format";
import type { InvoiceListRow } from "../queries";

const STATUS: Record<InvoiceListRow["status"], { label: string; variant: BadgeVariant }> = {
  TO_INVOICE: { label: "Por facturar", variant: "warning" },
  PENDING: { label: "Pendiente", variant: "warning" },
  PARTIAL: { label: "Parcial", variant: "info" },
  PAID: { label: "Pagada", variant: "success" },
};

function noteHref(row: InvoiceListRow) {
  const params = new URLSearchParams({ number: row.noteReference });
  if (row.noteMonth) {
    params.set("mode", "month");
    params.set("anchor", row.noteMonth);
  }
  return `/admin/notas?${params}`;
}

export function InvoiceList({ rows }: { rows: InvoiceListRow[] }) {
  if (rows.length === 0) {
    return <p className="py-10 text-center text-sm text-[var(--color-text-muted)]">No hay facturas con estos filtros.</p>;
  }

  return (
    <ul className="grid gap-3 lg:grid-cols-2">
      {rows.map((row) => {
        const status = STATUS[row.status];
        return (
          <li
            key={`${row.payableNoteId}:${row.invoiceId ?? "to-invoice"}`}
            aria-label={`${row.customerName}, ${row.folio ? `factura ${row.folio}` : status.label}`}
            className="grid gap-2 rounded-[var(--radius-sm)] border border-[var(--color-border-light)] bg-[var(--color-surface)] p-4 text-sm"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <span className="font-semibold text-[var(--color-text-main)]">{row.customerName}</span>
              <Badge variant={status.variant}>{status.label}</Badge>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-[var(--color-text-muted)]">
              <span>{row.folio ? `Factura ${row.folio}` : "Sin factura todavía"}</span>
              <span className="font-medium text-[var(--color-text-main)]">{formatCents(row.totalCents)}</span>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Link className="underline" href={noteHref(row)}>{`Nota ${row.noteReference}`}</Link>
              {row.invoiceId && row.status !== "PAID" ? (
                <span className="text-[var(--color-text-muted)]">{`Por cobrar ${formatCents(row.pendingCents)}`}</span>
              ) : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
