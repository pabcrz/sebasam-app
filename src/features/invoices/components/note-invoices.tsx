"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Badge, Checkbox, Button, ConfirmDialog, type BadgeVariant } from "@/components/ui";
import { formatCents } from "@/features/quotes/lib/format";
import { cancelInvoiceAction, setRequiresInvoiceAction } from "../actions";
import type { NoteInvoicing } from "../queries";
import type { InvoiceStatus } from "../status";
import { InvoiceUploadDialog, invoiceLabel } from "./invoice-upload-dialog";

const STATUS: Record<InvoiceStatus, { label: string; variant: BadgeVariant }> = {
  PENDING: { label: "Pendiente", variant: "warning" },
  PARTIAL: { label: "Parcial", variant: "info" },
  PAID: { label: "Pagada", variant: "success" },
};

export function NoteInvoices({ invoicing }: { invoicing: NoteInvoicing }) {
  const router = useRouter();
  const [cancelling, setCancelling] = React.useState<{ id: string; label: string } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      router.refresh();
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo completar la acción.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      aria-labelledby={`invoices-${invoicing.payableNoteId}`}
      className="grid gap-3 rounded-[var(--radius-sm)] border border-[var(--color-border-light)] bg-[var(--color-surface)] p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={`invoices-${invoicing.payableNoteId}`} className="text-base font-semibold text-[var(--color-text-main)]">Facturas</h3>
        {invoicing.toInvoice ? <Badge variant="warning">Por facturar</Badge> : null}
      </div>
      <p className="text-sm text-[var(--color-text-muted)]">
        {`Facturado ${formatCents(invoicing.invoicedCents)} de ${formatCents(invoicing.noteTotalCents)}`}
      </p>

      <Checkbox
        label="Requiere factura"
        checked={invoicing.requiresInvoice}
        disabled={busy}
        onCheckedChange={(checked) => run(() => setRequiresInvoiceAction(invoicing.payableNoteId, checked === true))}
      />

      {invoicing.invoices.length === 0 ? (
        <p className="text-sm text-[var(--color-text-muted)]">Todavía no hay facturas en esta nota.</p>
      ) : (
        <ul className="grid gap-2">
          {invoicing.invoices.map((invoice) => {
            const label = invoiceLabel(invoice);
            const status = STATUS[invoice.status];
            return (
              <li
                key={invoice.id}
                aria-label={`Factura ${label}`}
                className="grid gap-1 rounded-[var(--radius-sm)] border border-[var(--color-border-light)] bg-[var(--color-bg-soft)] p-3 text-sm"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-[var(--color-text-main)]">{label}</span>
                  <span className="flex items-center gap-2">
                    {invoice.paymentMethod === "PPD" ? <Badge variant="default">PPD</Badge> : null}
                    <Badge variant={status.variant}>{status.label}</Badge>
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[var(--color-text-muted)]">
                  <span>{formatCents(invoice.totalCents)}</span>
                  {invoice.status !== "PAID" ? <span>{`Por cobrar ${formatCents(invoice.pendingCents)}`}</span> : null}
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <a className="underline" href={`/admin/facturas/${invoice.id}/xml`}>XML</a>
                  {invoice.hasPdf ? <a className="underline" href={`/admin/facturas/${invoice.id}/pdf`}>PDF</a> : null}
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={`Cancelar factura ${label}`}
                    onClick={() => setCancelling({ id: invoice.id, label })}
                  >
                    Cancelar
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {invoicing.warnings.length > 0 ? (
        <ul className="grid gap-1 text-xs text-[var(--color-status-warning-fg)]">
          {invoicing.warnings.map((warning) => <li key={warning}>{warning}</li>)}
        </ul>
      ) : null}

      {invoicing.hasTax ? (
        <div><InvoiceUploadDialog payableNoteId={invoicing.payableNoteId} /></div>
      ) : (
        <p className="text-sm text-[var(--color-text-muted)]">
          Esta nota no incluye IVA. Usa &quot;Corregir nota&quot; para agregarlo antes de facturar.
        </p>
      )}

      {error ? <p role="alert" className="text-sm text-[var(--color-status-danger-fg)]">{error}</p> : null}

      <ConfirmDialog
        open={cancelling !== null}
        onOpenChange={(open) => { if (!open && !busy) setCancelling(null); }}
        title={`Cancelar factura ${cancelling?.label ?? ""}`}
        description="La factura deja de contar en esta nota. No se cancela ante el SAT: eso se hace en el software de facturación."
        confirmLabel="Cancelar factura"
        cancelLabel="Volver"
        variant="danger"
        loading={busy}
        onConfirm={async () => {
          if (cancelling && (await run(() => cancelInvoiceAction(cancelling.id)))) setCancelling(null);
        }}
      />
    </section>
  );
}
