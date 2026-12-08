# Customer Invoice Tracking Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Upload customer CFDI invoices against notes and see which are pending, partial or paid without capturing payments twice.

**Architecture:** A new `src/features/invoices` feature stores invoices and invoice-note links. Invoice status is never stored: a pure function derives it from the note's active `PaymentApplication` rows, honoring an optional `Payment.invoiceId` and covering the rest oldest-first. Money logic only gains that optional field.

**Tech Stack:** Next.js 16, Prisma 7, Supabase Storage, Vitest, `fast-xml-parser` (new).

**Spec:** `docs/superpowers/specs/2026-12-01-control-facturas-clientes-design.md`

## Global Constraints

- Follow `docs/AI_WORKFLOW.md`: GitHub issue first, branch from `develop`, ODD tracking.
- Read the relevant guide in `node_modules/next/dist/docs/` before adding routes or pages.
- Do not change how balances, reversals or corrections are calculated. Never store an invoice status or let anyone mark an invoice paid.
- Migration is additive only, enables RLS on new tables (`docs/DATABASE_SAFETY.md`), and is created against local Postgres only.
- Private bucket `customer-invoices`, signed URLs of 60 s, XML plus PDF at most 4 MB combined (Vercel body limit; stricter than the spec's per-file limit).
- Accept only stamped CFDI 4.0, `TipoDeComprobante="I"`, `Moneda="MXN"`. XML required, PDF optional.
- Money in integer cents.
- View, upload, cancel and mark "Requiere factura": `requireOperationalRole()`. Payment permissions unchanged.
- UI copy in Mexican Spanish; code, test names and comments in English. Test XML uses fictitious data.
- Out of scope: stamping, supplier invoices, Excel import, multi-note UI, payment complements, closing withheld balances.

## Review Focus

- XML with a UTF-8 BOM or different namespace prefixes: parses the same (Task 2).
- Same UUID uploaded twice, or in lowercase: one record and a clear message (Task 3).
- Split invoices that miss the note total by a few cents: not stuck in "Por facturar"; tolerance is 100 cents (Task 1).
- A designated payment is reversed or corrected: status recalculates and the replacement keeps the invoice (Task 4).
- Sale notes without a work order: invoices and payment selector work through `payableNoteId` (Tasks 5, 6).

---

### Task 1: Schema and status calculation

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/<generated>_add_customer_invoices/migration.sql`
- Create: `src/features/invoices/status.ts`
- Test: `src/features/invoices/status.test.ts`

**Interfaces — Produces:**
- Model `CustomerInvoice`: `id`, `uuid` (unique), `series?`, `folio?`, `issuedAt`, `issuerRfc`, `receiverRfc`, `receiverName?`, `subtotalCents`, `totalCents`, `withheldCents` (default 0), `paymentMethod` (enum `InvoicePaymentMethod { PUE PPD }`), `xmlPath`, `pdfPath?`, `uploadedById?` (Uuid), `cancelledAt?`, `createdAt`, `updatedAt`.
- Model `CustomerInvoiceNote`: `invoiceId`, `payableNoteId`, `amountCents`; `@@id([invoiceId, payableNoteId])`, index on `payableNoteId`, `onDelete: Restrict`.
- `Payment.invoiceId String?` (relation, `onDelete: Restrict`, indexed).
- `PayableNote.requiresInvoice Boolean @default(false)`.
- In `status.ts`:

```ts
export const INVOICE_TOLERANCE_CENTS = 100;
export type InvoiceStatus = "PENDING" | "PARTIAL" | "PAID";
export type InvoiceForStatus = { id: string; issuedAt: Date; series: string | null; folio: string | null; linkCents: number; withheldCents: number; cancelledAt: Date | null };
export type ApplicationForStatus = { amountCents: number; invoiceId: string | null };
export type InvoiceCoverage = { coveredCents: number; pendingCents: number; status: InvoiceStatus };
export function allocateNotePayments(invoices: InvoiceForStatus[], applications: ApplicationForStatus[]): Map<string, InvoiceCoverage>;
export function summarizeNoteInvoicing(input: { noteTotalCents: number; hasTax: boolean; requiresInvoice: boolean; invoices: InvoiceForStatus[] }): { invoicedCents: number; withheldCents: number; toInvoice: boolean; warnings: string[] };
```

Callers pass only active applications. Cancelled invoices are excluded from both results.

- [ ] **Step 1: Write the failing tests.** With invoices A1, A2, A3 of `400000` each, dated in order:
  - `covers the oldest invoice first when no invoice is chosen`: `[400000/null]` → A1 `PAID`, A2 `PENDING`, A3 `PENDING`.
  - `covers the chosen invoice`: `[400000/A2]` → A2 `PAID`, A1 and A3 `PENDING`.
  - `moves the excess of a chosen invoice to the oldest`: `[600000/A2]` → A1 `PARTIAL` 200000, A2 `PAID`.
  - `spreads an undesignated payment`: `[600000/null]` → A1 `PAID`, A2 `PARTIAL` 200000.
  - `applies chosen payments before automatic ones`: `[400000/null, 400000/A1]` → A1 and A2 `PAID`.
  - `treats an unknown or cancelled chosen invoice as automatic`.
  - `orders same-date invoices by series then folio` (folios compared numerically: 9 before 10).
  - `adds withheld cents to the invoiced amount`: note 1160000, one invoice link 1147500, withheld 12500 → `invoicedCents` 1160000, `toInvoice` false, warnings include `Esta nota quedará con $125.00 pendientes por retención.` (format with `formatCents`).
  - `is to invoice while short by more than the tolerance`: required, 100 short → false; 101 short → true; not required → false.
  - `warns when invoices exceed the total` beyond tolerance: `Las facturas superan el total de la nota.`
  - `warns when an invoiced note has no tax`: `La nota tiene facturas pero ya no incluye IVA.`
- [ ] **Step 2:** `pnpm vitest run src/features/invoices/status.test.ts` → FAIL (module not found).
- [ ] **Step 3:** Add the models, run `pnpm db:migrate:dev -- --name add_customer_invoices`, append `ENABLE ROW LEVEL SECURITY` for both new tables, implement `status.ts`.
- [ ] **Step 4:** Same test command → PASS; `pnpm typecheck` → no errors.
- [ ] **Step 5:** Commit `feat(invoices): add invoice models and derived payment status`.

### Task 2: CFDI parser

**Files:**
- Create: `src/features/invoices/cfdi.ts`, `src/features/invoices/cfdi.test.ts`
- Modify: `package.json`, `pnpm-lock.yaml`

**Interfaces — Produces:**

```ts
export type ParsedCfdi = { uuid: string; series: string | null; folio: string | null; issuedAt: Date; issuerRfc: string; receiverRfc: string; receiverName: string | null; subtotalCents: number; totalCents: number; withheldCents: number; paymentMethod: "PUE" | "PPD" };
export class CfdiError extends Error {}
export function parseCfdi(xml: string): ParsedCfdi;
```

`uuid` and RFCs uppercase. `Fecha` has no zone: read it as `-06:00`. `withheldCents` comes from the root `Impuestos/@TotalImpuestosRetenidos` only (not per concept). Parse amounts from the decimal string, rounding to cents.

- [ ] **Step 1: Write the failing tests** over a fictitious fixture (Total `11475.00`, SubTotal `10000.00`, withheld `125.00`):
  - `reads a stamped CFDI 4.0`: every field, `totalCents` 1147500, `withheldCents` 12500.
  - `reads zero withholding when absent`.
  - `accepts a BOM and other namespace prefixes`; `uppercases a lowercase UUID`.
  - Rejections, each with its exact message:
    - not XML, or containing `<!DOCTYPE` / `<!ENTITY` → `El archivo no es un XML de factura válido.`
    - `Version="3.3"`, `TipoDeComprobante="P"` or `"E"`, `Moneda="USD"` → `Solo se admiten facturas CFDI 4.0 de ingreso en pesos mexicanos.`
    - no `TimbreFiscalDigital` UUID → `El XML no está timbrado.`
    - missing or non-numeric `Total`, missing RFC or `MetodoPago` → `El archivo no es un XML de factura válido.`
- [ ] **Step 2:** `pnpm vitest run src/features/invoices/cfdi.test.ts` → FAIL.
- [ ] **Step 3:** `pnpm add fast-xml-parser`; implement with `removeNSPrefix: true`, attribute values kept as strings, DOCTYPE rejected before parsing.
- [ ] **Step 4:** Tests → PASS.
- [ ] **Step 5:** Commit `feat(invoices): parse stamped CFDI 4.0 XML`.

### Task 3: Storage, domain and routes

**Files:**
- Create: `src/features/invoices/storage.ts` (follow `src/features/balance/expenses/receipts.ts`)
- Create: `src/features/invoices/domain.ts`, `domain.test.ts`, `actions.ts`, `actions.test.ts`
- Create: `src/app/admin/(protected)/facturas/subir/route.ts`, `route.test.ts`
- Create: `src/app/admin/(protected)/facturas/[invoiceId]/[kind]/route.ts`, `route.test.ts`
- Modify: `.env.example` (add `BUSINESS_RFCS`, comma-separated, fictitious value)

**Interfaces — Consumes:** `parseCfdi`, `summarizeNoteInvoicing`.
**Produces:**
- `storeInvoiceFile(bytes: Uint8Array, kind: "xml" | "pdf"): Promise<string>`; `invoiceFileUrl(path: string): Promise<string | null>`
- `previewInvoice(input: { payableNoteId: string; xml: Uint8Array }): Promise<{ cfdi: ParsedCfdi; warnings: string[] }>`
- `registerInvoice(input: { payableNoteId: string; xml: Uint8Array; pdf?: Uint8Array; actorId?: string }): Promise<{ invoiceId: string }>`
- `class InvoiceError extends Error`
- Actions `cancelInvoiceAction(invoiceId: string)`, `setRequiresInvoiceAction(payableNoteId: string, value: boolean)`
- `POST /admin/facturas/subir`: multipart `payableNoteId`, `xml`, `pdf?`, `confirm?`. Without `confirm=1` returns the preview and stores nothing; with it, parses again and registers. Never trust parsed values from the client.
- `GET /admin/facturas/{invoiceId}/{xml|pdf}`: redirect to the signed URL, 404 if missing.

Note has tax when `quote.taxCents > 0` (fall back to `PayableNote.taxCents` without a quote). Note total comes from `getPayableNoteReadModel`. The single link's `amountCents` is the invoice total.

- [ ] **Step 1: Write the failing domain tests** (mock Prisma and storage as `src/features/payments/domain.test.ts` does):
  - rejects a note that is not `ISSUED`: `Solo se pueden facturar notas con cuenta por cobrar vigente.`
  - rejects a note without tax: `La nota no incluye IVA. Usa "Corregir nota" para agregarlo antes de facturar.`
  - rejects a foreign issuer: `El RFC emisor no pertenece al negocio.`; empty `BUSINESS_RFCS`: `Falta configurar los RFC del negocio.`
  - rejects a duplicate UUID: `Esta factura ya está registrada en la nota <referenceNumber>.`; a unique-constraint race (`P2002`) yields the same error type.
  - reactivates a cancelled UUID with the new link and files, clearing `cancelledAt`.
  - warns, without blocking, on receiver mismatch with the customer's fiscal profiles (`El RFC receptor no coincide con los datos fiscales del cliente.`) and on exceeding the total.
  - preview stores nothing; register marks `requiresInvoice` true.
  - cancel sets `cancelledAt` and deletes nothing.
- [ ] **Step 2: Write route and action tests:** unauthorized role → 403; missing XML → 400; XML plus PDF over 4 MB → 400 `Los archivos pesan más de 4 MB.`; non-PDF in `pdf` (no `%PDF` header) → 400 `El PDF no es válido.`; `InvoiceError`/`CfdiError` → 400 with its message; actions call `requireOperationalRole` and revalidate `/admin/notas` and `/admin/facturas`.
- [ ] **Step 3:** `pnpm vitest run src/features/invoices "src/app/admin/(protected)/facturas"` → FAIL.
- [ ] **Step 4:** Implement the files above.
- [ ] **Step 5:** Same command → PASS.
- [ ] **Step 6:** Commit `feat(invoices): upload, download and cancel customer invoices`.

### Task 4: Payments remember the chosen invoice

**Files:**
- Modify: `src/features/payments/domain.ts` (`RecordPaymentInput`, `recordPayment` ~296, `correctPayment` replacement create ~1050)
- Modify: `src/features/payable-notes/domain.ts` (`recordPayableNotePayment`)
- Modify: `src/features/payments/actions.ts`, `src/features/invoices/domain.ts`
- Test: existing `domain.test.ts`, `payable-note-payment.test.ts`, `actions.test.ts`

**Interfaces — Produces:**
- `assertInvoiceForNote(tx, invoiceId: string, payableNoteId: string): Promise<void>` throws `La factura elegida no pertenece a esta nota o está cancelada.`
- `invoiceId?: string` on both domain inputs.
- `recordPaymentAction(workOrderId, amount, operationKey, method, invoiceId?)` and the same trailing parameter on `recordPayableNotePaymentAction`.

- [ ] **Step 1: Write the failing tests:** both record paths persist `invoiceId`; omitting it persists `null`; a foreign or cancelled invoice creates no payment and no ledger entry; `invoiceId` with no target note is rejected; `correctPayment` copies `invoiceId` to the replacement; empty string from a form is treated as absent.
- [ ] **Step 2:** `pnpm vitest run src/features/payments` → new tests FAIL.
- [ ] **Step 3:** Implement, validating inside the existing transaction. Leave `applyCustomerCredit` and reversal untouched.
- [ ] **Step 4:** Add to `domain.test.ts` or the quote correction test: adding IVA to a note with a prior payment leaves `pending = new total − paid`. If it fails, stop and report: that is an existing correction bug, outside this plan.
- [ ] **Step 5:** `pnpm vitest run src/features/payments src/features/quotes` → PASS.
- [ ] **Step 6:** Commit `feat(payments): record the invoice a payment is meant for`.

### Task 5: Invoices in the note detail

**Files:**
- Create: `src/features/invoices/queries.ts`, `queries.test.ts`
- Create: `src/features/invoices/components/note-invoices.tsx`, `invoice-upload-dialog.tsx`, and their tests
- Modify: `src/app/admin/(protected)/notas/page.tsx`, `src/features/work-orders/components/work-order-completed-list.tsx`, `nota-detail-dialog.tsx`

**Interfaces — Produces:**

```ts
export type NoteInvoice = InvoiceForStatus & InvoiceCoverage & { uuid: string; totalCents: number; paymentMethod: "PUE" | "PPD"; hasPdf: boolean };
export type NoteInvoicing = { payableNoteId: string; noteTotalCents: number; hasTax: boolean; requiresInvoice: boolean; invoicedCents: number; toInvoice: boolean; warnings: string[]; invoices: NoteInvoice[] };
export function getNoteInvoicing(payableNoteIds: string[]): Promise<Map<string, NoteInvoicing>>;
```

Constant number of queries regardless of note count. Only applications with `reversedAt: null` from `PAID`, unreversed payments.

- [ ] **Step 1: Write failing tests:** query excludes reversed applications and payments and passes `Payment.invoiceId` to the allocator; section shows heading `Facturas`, `Facturado $X de $Y`, folio, amount, badge `Pendiente`/`Parcial`/`Pagada`, `PPD` label, XML/PDF links, `Por facturar`, checkbox `Requiere factura`, warnings; note without tax shows the IVA message instead of `Agregar factura`; upload dialog shows parsed data and warnings before `Confirmar`; cancel asks confirmation; a sale note renders the section.
- [ ] **Step 2:** `pnpm vitest run src/features/invoices src/features/work-orders` → FAIL.
- [ ] **Step 3:** Implement with house components from `@/components/ui`.
- [ ] **Step 4:** Same command → PASS. Verify in the browser preview on mobile and desktop.
- [ ] **Step 5:** Commit `feat(invoices): manage invoices from the note detail`.

### Task 6: Choose the invoice when paying

**Files:**
- Modify: `src/features/payments/components/cash-payment-dialog.tsx`, `nota-detail-dialog.tsx`, `src/features/customers/components/customer-statement-view.tsx`, `src/app/admin/(protected)/customers/[id]/estado-de-cuenta/page.tsx`
- Test: the dialog and statement view tests

**Interfaces — Consumes:** `getNoteInvoicing`, actions from Task 4.
**Produces:** prop `invoices?: { id: string; label: string; pendingCents: number }[]`; `action` gains `invoiceId?: string`.

- [ ] **Step 1: Write failing tests:** without pending invoices the dialog renders as today; with them, select `Aplicar a` defaults to `Automático: la más antigua`; choosing one fills the amount with `min(invoice pending, note remaining)` and sends its id; automatic sends no id and fills the note's remaining balance (full payment by default applies only when invoices exist); the amount stays editable; the selection resets on reopen.
- [ ] **Step 2:** `pnpm vitest run src/features/payments/components src/features/customers` → FAIL.
- [ ] **Step 3:** Implement and pass invoices from both screens.
- [ ] **Step 4:** Same command → PASS.
- [ ] **Step 5:** Commit `feat(payments): choose the invoice when recording a payment`.

### Task 7: Invoices list, navigation and guide

**Files:**
- Create: `src/app/admin/(protected)/facturas/page.tsx`, `page.test.tsx`, `src/features/invoices/components/invoice-list.tsx`
- Modify: `src/features/invoices/queries.ts`, `src/components/layout/admin-nav.ts`, `admin-nav.test.ts`, `docs/product-guide/`

**Interfaces — Produces:** `listInvoicing(input: { status: "all" | "to-invoice" | "pending" | "partial" | "paid"; search?: string; page: number }): Promise<{ rows: InvoiceListRow[]; hasNextPage: boolean; pendingCents: number }>` where `InvoiceListRow = { payableNoteId: string; noteReference: string; customerName: string; invoiceId: string | null; folio: string | null; totalCents: number; pendingCents: number; status: InvoiceStatus | "TO_INVOICE" }`.

shortcut: status is derived, so filter in memory over notes that have invoices or require one; revisit when that set passes ~500 notes. Page size 20.

- [ ] **Step 1: Write failing tests:** each filter (`Por facturar`, `Pendiente`, `Parcial`, `Pagada`); search by customer and folio; `pendingCents` sums all pending invoices regardless of page; cancelled invoices absent; nav shows `Facturas` to operational roles and not in the patron view; empty state.
- [ ] **Step 2:** `pnpm vitest run "src/app/admin/(protected)/facturas" src/features/invoices src/components/layout` → FAIL.
- [ ] **Step 3:** Implement; each row opens its note. Add the product guide page in Spanish.
- [ ] **Step 4:** `pnpm test:ui && pnpm typecheck && pnpm lint && pnpm build` → all pass.
- [ ] **Step 5:** Commit `feat(invoices): list invoices by payment status`.

## Release notes

Before release: set `BUSINESS_RFCS` in Vercel, back up the database, then `pnpm db:migrate:deploy`. Storage files are not covered by database backups: keep the external software and current folder until stage 3.
