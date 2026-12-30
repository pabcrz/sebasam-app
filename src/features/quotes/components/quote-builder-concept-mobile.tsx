"use client";

import * as React from "react";
import type { QuoteItemType } from "@/generated/prisma/enums";
import { Icon } from "@/components/ui/icon";
import { Button } from "@/components/ui";
import { formatCents } from "@/features/quotes/lib/format";
import { DragHandle, SortableItem } from "./quote-builder-dnd";
import { itemTypeLabels } from "./quote-builder-shared";
import { SwipeableRow } from "./swipeable-row";
import {
  ConceptDescriptionField,
  ConceptPayrollField,
  ConceptQuantityField,
  ConceptRowHandlers,
  ConceptRowModel,
  ConceptTypeSelect,
  ConceptUnitPriceField,
} from "./quote-builder-concept-fields";

function formatConceptSummaryDescription(description: string) {
  return description.trim().replace(/\p{L}/u, (letter) => letter.toLocaleUpperCase("es-MX"));
}

export type MobileConceptRowProps = ConceptRowHandlers & {
  model: ConceptRowModel;
  allowedItemTypes: QuoteItemType[];
  isExpanded: boolean;
  animated: boolean;
  onToggle: (rowId: string) => void;
  onRowRef: (rowId: string, node: HTMLElement | null) => void;
};

/** One concept in the flat mobile list: a summary that expands into the editor and collapses on Listo. */
export function MobileConceptRow({
  model,
  allowedItemTypes,
  isExpanded,
  animated,
  dispatch,
  onDescriptionRef,
  onToggle,
  onRowRef,
}: MobileConceptRowProps) {
  const { rowId, sectionIndex, itemIndex, displayIndex, item, pendingSummary, lineTotalCents } = model;
  const editorId = `concept-editor-${rowId}`;
  const handlers = { dispatch, onDescriptionRef };
  // An untouched concept reads "Nuevo concepto · $0.00" instead of a pending line.
  const isEmptyConcept = item.description.trim() === "" && item.unitPrice.trim() === "";
  const countsForPayroll = item.type === "LABOR" || (item.type === "OTHER" && Boolean(item.includeInPayroll));

  const amount = (
    <output
      className="shrink-0 font-semibold tabular-nums text-[var(--color-text-main)]"
      data-testid={`concept-total-${displayIndex}`}
      aria-label={`Importe del concepto ${displayIndex + 1}`}
    >
      {isEmptyConcept ? formatCents(0) : lineTotalCents === null ? "Pendiente" : formatCents(lineTotalCents)}
    </output>
  );

  return (
    // -mx-3 cancels the section card's p-3 (quote-builder-items-step.tsx): change them together.
    <SortableItem
      id={rowId}
      className={`border-t border-[var(--color-border-light)] first:border-t-0 ${isExpanded ? "-mx-3" : ""}`}
    >
      <SwipeableRow
        disabled={isExpanded}
        onConfirmDelete={() => dispatch({ type: "removeItem", sectionIndex, itemIndex })}
        aria-label={`Eliminar concepto ${displayIndex + 1}`}
      >
        <div
          ref={(node) => onRowRef(rowId, node)}
          data-testid={`concept-row-${displayIndex}`}
          className={`grid ${isExpanded ? "bg-[color-mix(in_srgb,var(--color-tonal-bg)_80%,var(--color-surface))] px-3" : "bg-[var(--color-surface)]"}${animated ? " motion-safe:animate-fade-in motion-safe:animate-duration-200" : ""}`}
        >
          <div className="flex items-center gap-1">
            <DragHandle
              ariaLabel={`Reordenar concepto ${displayIndex + 1}`}
              className="size-10 shrink-0 touch-none cursor-grab"
            />
            <button
              type="button"
              aria-controls={editorId}
              aria-expanded={isExpanded}
              onClick={() => onToggle(rowId)}
              data-testid={`concept-summary-${displayIndex}`}
              className="flex min-h-14 min-w-0 flex-1 items-center gap-2 rounded-[var(--radius-sm)] py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-focus-ring)]"
            >
              <span className="grid min-w-0 flex-1 gap-0.5">
                <span className="break-words text-[15px] font-semibold leading-5 text-[var(--color-text-main)]">
                  {isEmptyConcept ? "Nuevo concepto" : formatConceptSummaryDescription(item.description) || "Concepto sin descripción"}
                </span>
                {isEmptyConcept || isExpanded ? null : (
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--color-text-muted)]">
                    {pendingSummary ? (
                      <span className="font-medium text-[var(--color-status-danger-fg)]">{pendingSummary}</span>
                    ) : null}
                    <span>
                      {itemTypeLabels[item.type]}
                      {Number(item.quantity) !== 1 && model.unitPriceCents !== null && item.quantity.trim() !== "" ? (
                        <>
                          {" · "}
                          <span className="whitespace-nowrap">{`${item.quantity} × ${formatCents(model.unitPriceCents)}`}</span>
                        </>
                      ) : null}
                    </span>
                    {countsForPayroll ? (
                      <span className="font-semibold text-[var(--color-status-success-fg)]">Nómina</span>
                    ) : null}
                  </span>
                )}
              </span>
              {isExpanded ? null : <span className="text-sm">{amount}</span>}
              <span className="shrink-0 text-[var(--color-text-muted)]" aria-hidden="true">
                <Icon name={isExpanded ? "chevron-up" : "chevron-down"} className="h-4 w-4" />
              </span>
            </button>
          </div>

          <div id={editorId} hidden={!isExpanded} className="grid gap-3 py-2 pb-4">
            <input type="hidden" name={`sections.${sectionIndex}.items.${itemIndex}.type`} value={item.type} />
            <ConceptDescriptionField model={model} mode="stacked" {...handlers} />
            <div
              className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-start gap-3"
              data-testid={`quantity-price-row-${displayIndex}`}
            >
              <ConceptQuantityField model={model} mode="stacked" dispatch={dispatch} />
              <ConceptUnitPriceField model={model} mode="stacked" dispatch={dispatch} />
            </div>
            {isExpanded ? (
              <div className="flex items-center justify-between gap-3 border-t border-dashed border-[var(--color-border-light)] pt-3">
                <span className="text-sm font-medium text-[var(--color-text-main)]">Importe</span>
                <span className="text-xl">{amount}</span>
              </div>
            ) : null}
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm text-[var(--color-text-muted-fg)]">Tipo</span>
              <div className="w-44">
                <ConceptTypeSelect
                  model={model}
                  allowedItemTypes={allowedItemTypes}
                  dispatch={dispatch}
                  className="h-[var(--tap-min-height)] w-full gap-1 bg-[var(--color-surface)] px-3 text-sm"
                />
              </div>
            </div>
            <ConceptPayrollField model={model} mode="stacked" dispatch={dispatch} />
            <div className="flex flex-wrap items-center gap-1 pt-1">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={`Duplicar concepto ${displayIndex + 1}`}
                onClick={() => dispatch({ type: "duplicateItem", sectionIndex, itemIndex })}
              >
                <Icon name="copy" className="size-4" aria-hidden="true" />
                Duplicar
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={`Eliminar concepto ${displayIndex + 1}`}
                onClick={() => dispatch({ type: "removeItem", sectionIndex, itemIndex })}
                className="text-[var(--color-status-danger-fg)] hover:bg-[var(--color-status-danger-bg)]"
              >
                <Icon name="trash" className="size-4" aria-hidden="true" />
                Eliminar
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                // A tonal button would vanish on the tinted row.
                className="ml-auto text-[var(--color-tonal-fg)]"
                aria-controls={editorId}
                onClick={() => onToggle(rowId)}
              >
                Listo
              </Button>
            </div>
          </div>
        </div>
      </SwipeableRow>
    </SortableItem>
  );
}
