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
import { paySupplierInvoiceAction } from "../actions";
import type { SupplierInvoiceRow } from "../queries";
import { newPayment, PaymentFields } from "./payment-fields";

export function SupplierInvoicePayDialog({
  row,
  onPaid,
}: {
  row: Pick<SupplierInvoiceRow, "id" | "label" | "supplierName" | "pendingCents" | "paidCents" | "supplierCategory">;
  onPaid: () => void;
}) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [values, setValues] = React.useState(() => newPayment(row.pendingCents));
  // Kept from when the dialog opened, so a retry cannot record the same payment twice.
  const [paidAtOpen, setPaidAtOpen] = React.useState(row.paidCents);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);
  const askCategory = row.supplierCategory === null;

  async function submit() {
    setLoading(true);
    setError(null);
    const body = new FormData();
    for (const [key, value] of Object.entries(values)) body.set(key, value);
    body.set("paidCents", String(paidAtOpen));
    try {
      const result = await paySupplierInvoiceAction(row.id, body);
      if (result.error) {
        setError(result.error);
        router.refresh();
      } else {
        setOpen(false);
        onPaid();
        router.refresh();
      }
    } catch {
      setError("No se pudo registrar el pago. Intenta de nuevo.");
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
        aria-label={`Pagar factura ${row.label}`}
        onClick={() => {
          setValues(newPayment(row.pendingCents));
          setPaidAtOpen(row.paidCents);
          setError(null);
          setOpen(true);
        }}
      >
        Pagar
      </Button>
      <Dialog open={open} onOpenChange={(next) => { if (!loading) setOpen(next); }}>
        <DialogMobileContent className="max-w-md">
          <DialogMobileHeader>
            <DialogTitle>{`Pagar factura ${row.label}`}</DialogTitle>
            <DialogDescription>{`El pago a ${row.supplierName} se registra como gasto.`}</DialogDescription>
            <DialogMobileClose aria-label="Cerrar" disabled={loading} />
          </DialogMobileHeader>
          <DialogMobileBody>
            <div className="grid gap-4">
              <PaymentFields values={values} onChange={setValues} askCategory={askCategory} disabled={loading} />
              {error ? <p role="alert" className="text-sm text-[var(--color-danger)]">{error}</p> : null}
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={loading}>Cancelar</Button>
                <Button type="button" loading={loading} disabled={askCategory && !values.category} onClick={submit}>Registrar pago</Button>
              </DialogFooter>
            </div>
          </DialogMobileBody>
        </DialogMobileContent>
      </Dialog>
    </>
  );
}
