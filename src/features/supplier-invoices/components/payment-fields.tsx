"use client";

import * as React from "react";
import { Input, Label, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui";
import { EXPENSE_CATEGORIES, EXPENSE_PAYMENT_METHODS } from "@/features/balance/expenses/categories";

export type PaymentValues = { amount: string; spentAt: string; paymentMethod: string; category: string };

/** A new payment: the given amount, today in Mexico City. */
export function newPayment(cents: number): PaymentValues {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date());
  return { amount: (cents / 100).toFixed(2), spentAt: today, paymentMethod: "", category: "" };
}

export function PaymentFields({
  values,
  onChange,
  askCategory,
  disabled,
}: {
  values: PaymentValues;
  onChange: (values: PaymentValues) => void;
  /** True when the supplier has no usual category yet, so one has to be chosen. */
  askCategory: boolean;
  disabled: boolean;
}) {
  const id = React.useId();
  const set = (patch: Partial<PaymentValues>) => onChange({ ...values, ...patch });

  return (
    <div className="grid gap-3">
      <div className="grid gap-2">
        <Label htmlFor={`${id}-amount`}>Monto pagado</Label>
        <Input id={`${id}-amount`} inputMode="decimal" value={values.amount} disabled={disabled} onChange={(event) => set({ amount: event.target.value })} />
      </div>
      <div className="grid gap-2">
        <Label htmlFor={`${id}-date`}>Fecha de pago</Label>
        <Input id={`${id}-date`} type="date" value={values.spentAt} disabled={disabled} onChange={(event) => set({ spentAt: event.target.value })} />
      </div>
      <div className="grid gap-2">
        <Label htmlFor={`${id}-method`}>Método de pago</Label>
        <Select value={values.paymentMethod} onValueChange={(paymentMethod) => set({ paymentMethod })} disabled={disabled}>
          <SelectTrigger id={`${id}-method`}><SelectValue placeholder="Sin especificar" /></SelectTrigger>
          <SelectContent>
            {EXPENSE_PAYMENT_METHODS.map((method) => <SelectItem key={method.value} value={method.value}>{method.label}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      {askCategory ? (
        <div className="grid gap-2">
          <Label htmlFor={`${id}-category`}>Categoría</Label>
          <Select value={values.category} onValueChange={(category) => set({ category })} disabled={disabled}>
            <SelectTrigger id={`${id}-category`}><SelectValue placeholder="Elige una categoría" /></SelectTrigger>
            <SelectContent>
              {EXPENSE_CATEGORIES.map((category) => <SelectItem key={category.value} value={category.value}>{category.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      ) : null}
    </div>
  );
}
