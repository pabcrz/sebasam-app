"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Badge, Button, ConfirmDialog, type BadgeVariant } from "@/components/ui";
import { formatCents } from "@/features/quotes/lib/format";
import { cancelSupplierInvoiceAction } from "../actions";
import type { SupplierInvoiceRow } from "../queries";
import { SupplierInvoicePayDialog } from "./supplier-invoice-pay-dialog";

const STATUS: Record<SupplierInvoiceRow["status"], { label: string; variant: BadgeVariant }> = {
  PENDING: { label: "Pendiente", variant: "warning" },
  PARTIAL: { label: "Parcial", variant: "info" },
  PAID: { label: "Pagada", variant: "success" },
};

/** Invoice and due dates are calendar dates, so they are shown without shifting time zones. */
const date = (value: Date, timeZone: string) =>
  new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "short", year: "numeric", timeZone }).format(value);

export function SupplierInvoiceList({ rows, emptyMessage }: { rows: SupplierInvoiceRow[]; emptyMessage: string }) {
  const router = useRouter();
  const [cancelling, setCancelling] = React.useState<SupplierInvoiceRow | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [paid, setPaid] = React.useState(false);

  return (
    <>
      {paid ? <p role="status" className="text-sm text-[var(--color-text-main)]">Pago registrado.</p> : null}
      {rows.length === 0 ? <p className="py-10 text-center text-sm text-[var(--color-text-muted)]">{emptyMessage}</p> : null}
      {error ? <p role="alert" className="text-sm text-[var(--color-danger)]">{error}</p> : null}
      <ul className="grid gap-3 lg:grid-cols-2">
        {rows.map((row) => {
          const status = STATUS[row.status];
          const file = (kind: "xml" | "pdf") => `/admin/facturas/proveedores/${row.id}/${kind}`;
          return (
            <li
              key={row.id}
              aria-label={`${row.supplierName}, factura ${row.label}`}
              className="grid gap-2 rounded-[var(--radius-sm)] border border-[var(--color-border-light)] bg-[var(--color-surface)] p-4 text-sm"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <span className="font-semibold text-[var(--color-text-main)]">{row.supplierName}</span>
                <span className="flex gap-1">
                  {row.overdue ? <Badge variant="danger">Vencida</Badge> : null}
                  <Badge variant={status.variant}>{status.label}</Badge>
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[var(--color-text-muted)]">
                <span>{`Factura ${row.label} · ${date(row.issuedAt, "America/Mexico_City")}`}</span>
                <span className="font-medium text-[var(--color-text-main)]">{formatCents(row.totalCents)}</span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[var(--color-text-muted)]">
                <span>{row.dueDate ? `Vence ${date(row.dueDate, "UTC")}` : "Sin fecha límite"}</span>
                {row.status !== "PAID" ? <span>{`Por pagar ${formatCents(row.pendingCents)}`}</span> : null}
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <a className="underline" href={file("xml")} target="_blank" rel="noreferrer">XML</a>
                {row.hasPdf ? <a className="underline" href={file("pdf")} target="_blank" rel="noreferrer">PDF</a> : null}
                {row.status !== "PAID" ? <SupplierInvoicePayDialog row={row} onPaid={() => setPaid(true)} /> : null}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="ml-auto"
                  aria-label={`Cancelar factura ${row.label}`}
                  onClick={() => setCancelling(row)}
                >
                  Cancelar
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
      <ConfirmDialog
        open={cancelling !== null}
        onOpenChange={(open) => { if (!open && !busy) setCancelling(null); }}
        title={`Cancelar factura ${cancelling?.label ?? ""}`}
        description={`La factura deja de contar en lo que se debe. Los pagos ya registrados se conservan en Gastos. No se cancela ante el SAT.${
          cancelling?.paidCents
            ? ` Tiene ${formatCents(cancelling.paidCents)} pagados: si vas a subir la factura corregida, borra ese gasto en Gastos y regístralo desde la nueva.`
            : ""
        }`}
        confirmLabel="Cancelar factura"
        cancelLabel="Volver"
        variant="danger"
        onConfirm={async () => {
          if (!cancelling) return;
          setBusy(true);
          setError(null);
          try {
            await cancelSupplierInvoiceAction(cancelling.id);
            router.refresh();
          } catch {
            setError("No se pudo cancelar la factura. Actualiza la página e inténtalo de nuevo.");
          } finally {
            setBusy(false);
            setCancelling(null);
          }
        }}
      />
    </>
  );
}
