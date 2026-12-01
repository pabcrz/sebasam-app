"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  Button,
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogMobileBody,
  DialogMobileClose,
  DialogMobileContent,
  DialogMobileHeader,
  DialogTitle,
} from "@/components/ui";
import { formatCents, formatShortDate } from "@/features/quotes/lib/format";

type Preview = {
  cfdi: {
    uuid: string;
    series: string | null;
    folio: string | null;
    issuedAt: string;
    receiverRfc: string;
    receiverName: string | null;
    totalCents: number;
    withheldCents: number;
    paymentMethod: "PUE" | "PPD";
  };
  warnings: string[];
};

export function invoiceLabel(invoice: { series: string | null; folio: string | null; uuid: string }) {
  const number = [invoice.series, invoice.folio].filter(Boolean).join("-");
  return number || invoice.uuid.slice(0, 8);
}

const fileInputClass =
  "block w-full text-sm text-[var(--color-text-main)] file:mr-3 file:rounded-[var(--radius-sm)] file:border file:border-[var(--color-border-input)] file:bg-[var(--color-surface)] file:px-3 file:py-2 file:text-sm";

export function InvoiceUploadDialog({ payableNoteId }: { payableNoteId: string }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [xml, setXml] = React.useState<File | null>(null);
  const [pdf, setPdf] = React.useState<File | null>(null);
  const [preview, setPreview] = React.useState<Preview | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);

  function reset() {
    setXml(null);
    setPdf(null);
    setPreview(null);
    setError(null);
  }

  async function send(confirm: boolean) {
    if (!xml) return;
    setLoading(true);
    setError(null);
    const body = new FormData();
    body.set("payableNoteId", payableNoteId);
    body.set("xml", xml);
    if (pdf) body.set("pdf", pdf);
    if (confirm) body.set("confirm", "1");
    try {
      const response = await fetch("/admin/facturas/subir", { method: "POST", body });
      const data = await response.json();
      if (!response.ok) {
        setError(data?.error ?? "No se pudo leer la factura. Intenta de nuevo.");
      } else if (confirm) {
        setOpen(false);
        router.refresh();
      } else {
        setPreview(data.preview);
      }
    } catch {
      setError(confirm ? "No se pudo registrar la factura. Intenta de nuevo." : "No se pudo leer la factura. Intenta de nuevo.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => {
          reset();
          setOpen(true);
        }}
      >
        Agregar factura
      </Button>
      <Dialog open={open} onOpenChange={(next) => { if (!loading) setOpen(next); }}>
        <DialogMobileContent className="max-w-md">
          <DialogMobileHeader>
            <DialogTitle>Agregar factura</DialogTitle>
            <DialogDescription>Sube el XML de la factura ya timbrada; el PDF es opcional.</DialogDescription>
            <DialogMobileClose aria-label="Cerrar" disabled={loading} />
          </DialogMobileHeader>
          <DialogMobileBody>
            <div className="grid gap-4">
              <label className="grid gap-2 text-sm font-medium text-[var(--color-text-main)]">
                Archivo XML
                <input
                  type="file"
                  accept=".xml,text/xml,application/xml"
                  className={fileInputClass}
                  disabled={loading}
                  onChange={(event) => { setXml(event.target.files?.[0] ?? null); setPreview(null); setError(null); }}
                />
              </label>
              <label className="grid gap-2 text-sm font-medium text-[var(--color-text-main)]">
                Archivo PDF (opcional)
                <input
                  type="file"
                  accept=".pdf,application/pdf"
                  className={fileInputClass}
                  disabled={loading}
                  onChange={(event) => { setPdf(event.target.files?.[0] ?? null); setPreview(null); setError(null); }}
                />
              </label>

              {preview ? (
                <section className="grid gap-2 rounded-[var(--radius-sm)] border border-[var(--color-border-light)] bg-[var(--color-bg-soft)] p-3 text-sm">
                  <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
                    <dt className="text-[var(--color-text-muted)]">Folio</dt>
                    <dd className="text-right font-medium">{invoiceLabel(preview.cfdi)}</dd>
                    <dt className="text-[var(--color-text-muted)]">Fecha</dt>
                    <dd className="text-right">{formatShortDate(new Date(preview.cfdi.issuedAt), { timeZone: "America/Mexico_City" })}</dd>
                    <dt className="text-[var(--color-text-muted)]">Cliente</dt>
                    <dd className="text-right">{preview.cfdi.receiverName ?? preview.cfdi.receiverRfc}</dd>
                    <dt className="text-[var(--color-text-muted)]">Total</dt>
                    <dd className="text-right font-semibold">{formatCents(preview.cfdi.totalCents)}</dd>
                    <dt className="text-[var(--color-text-muted)]">Método de pago</dt>
                    <dd className="text-right">{preview.cfdi.paymentMethod}</dd>
                  </dl>
                  {preview.warnings.length > 0 ? (
                    <ul className="grid gap-1 text-xs text-[var(--color-status-warning-fg)]">
                      {preview.warnings.map((warning) => <li key={warning}>{warning}</li>)}
                    </ul>
                  ) : null}
                </section>
              ) : null}

              {error ? (
                <p role="alert" className="rounded-[var(--radius-sm)] border border-[var(--color-status-danger-border)] bg-[var(--color-status-danger-bg)] px-3 py-2 text-sm text-[var(--color-status-danger-fg)]">
                  {error}
                </p>
              ) : null}

              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={loading}>Cancelar</Button>
                {preview ? (
                  <Button type="button" loading={loading} onClick={() => send(true)}>Confirmar factura</Button>
                ) : (
                  <Button type="button" loading={loading} disabled={!xml} onClick={() => send(false)}>Revisar factura</Button>
                )}
              </DialogFooter>
            </div>
          </DialogMobileBody>
        </DialogMobileContent>
      </Dialog>
    </>
  );
}
