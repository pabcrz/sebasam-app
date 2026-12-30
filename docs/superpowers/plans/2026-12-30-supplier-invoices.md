# Supplier Invoices and Accounts Payable Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Upload supplier CFDI invoices, see how much is owed to each supplier, and pay them through the existing expenses without counting any cost twice.

**Architecture:** A new `src/features/supplier-invoices` feature stores invoices and their lines. Status is never stored: a pure function derives it from the active `Expense` rows linked through `Expense.supplierInvoiceId`. Paying creates a normal `Expense`, so `profit.ts` and Balance do not change. The CFDI parser, storage helpers and `/admin/facturas` page from stage 1 are extended, not copied.

**Tech Stack:** Next.js 16, Prisma 7, Supabase Storage, Vitest, `fast-xml-parser`.

**Spec:** `docs/superpowers/specs/2026-12-08-facturas-proveedores-design.md`

## Global Constraints

- Follow `docs/AI_WORKFLOW.md`: GitHub issue first (the executor asks the user for the issue number before opening a PR), branch `feature/facturas-proveedores` from `develop`, ODD tracking.
- Read the relevant guide in `node_modules/next/dist/docs/` before adding routes or pages.
- Do not change `src/features/balance/profit.ts` or how Balance counts expenses. A cost counts on the expense's `spentAt`. Never store an invoice status or let anyone mark an invoice paid.
- Migration is additive only, enables RLS on new tables (`docs/DATABASE_SAFETY.md`, pattern in `prisma/migrations/20261201120000_add_customer_invoices`), created against local Postgres only.
- Private bucket `supplier-invoices`, signed URLs of 60 s, XML plus PDF at most 4 MB combined.
- Accept only stamped CFDI 4.0, `TipoDeComprobante="I"`, `Moneda="MXN"`. XML required, PDF optional. Receiver must be in `BUSINESS_RFCS`.
- Money in integer cents, except line unit prices, which keep the CFDI's decimals (`Decimal(18,6)`, passed as strings) because piece costs such as 0.083333 must not round.
- Permissions: every supplier-invoice read and write uses `requireExpenseRole()`. Whoever pays does not see profit or the labor/parts split.
- Tolerance for "paid" is `INVOICE_TOLERANCE_CENTS` (100) from `src/features/invoices/status.ts`.
- UI copy in Mexican Spanish; code, test names and comments in English. Test XML uses fictitious data.
- Out of scope: part catalog, inventory, owner view, mailbox import, credit notes, payment complements, SAT validation.

## Review Focus

- A customer invoice uploaded here by mistake (issuer is a business RFC): rejected with a clear message (Task 3).
- Paying more than the pending amount: status is Pagada, pending is 0, never negative (Tasks 1, 5).
- A linked expense is edited in the Gastos tab or soft-deleted: edit keeps the link; delete stops covering and the balance reappears (Tasks 3, 5).
- XML with a single `Concepto` instead of several, and unit prices with six decimals: parsed without rounding (Task 2).
- Same supplier RFC with a differently written name reuses one supplier; same name with a different RFC makes a separate one (Task 3).

---

### Task 1: Schema and status calculation

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/<generated>_add_supplier_invoices/migration.sql`
- Create: `src/features/supplier-invoices/status.ts`, `status.test.ts`

**Interfaces — Produces:**
- Models `SupplierInvoice` (fields as in the spec's Datos section; `dueDate DateTime? @db.Date`, `paymentMethod InvoicePaymentMethod`, `uuid @unique`, relation to `ExpenseSupplier` via `supplierId`) and `SupplierInvoiceLine` (`invoiceId`, `description`, `quantity Decimal(18,6)`, `unit String?`, `unitPrice Decimal(18,6)`, `totalCents Int`, `sortOrder Int`, cascade on invoice delete).
- `Expense.supplierInvoiceId String?` with `@@index([supplierInvoiceId])`, relation `onDelete: Restrict`. `ExpenseSupplier.rfc String? @unique`.
- `supplierInvoiceCoverage(totalCents: number, paidCents: number): InvoiceCoverage` (type from `src/features/invoices/status.ts`).
- `isSupplierInvoiceOverdue(input: { dueDate: Date | null; status: InvoiceStatus; today: Date }): boolean`.

- [ ] **Step 1: Write failing tests** in `status.test.ts`: pending when `paidCents` is 0; partial when 0 < paid and missing more than 100; paid when missing at most 100 (`{ coveredCents, pendingCents: 0 }`); paid with overpayment clamps `pendingCents` to 0; a total of 50 with 0 paid stays pending; overdue only when `dueDate` is before `today` and status is not PAID, never when `dueDate` is null.
- [ ] **Step 2:** `pnpm vitest run src/features/supplier-invoices/status.test.ts` → FAIL.
- [ ] **Step 3:** Edit the schema, run `pnpm db:migrate:dev` against local Postgres to generate the migration, add the `ENABLE ROW LEVEL SECURITY` lines for both new tables, then implement `status.ts`.
- [ ] **Step 4:** Same test command → PASS; `pnpm prisma generate && pnpm typecheck` → pass.
- [ ] **Step 5:** Commit `feat(supplier-invoices): add schema and derived payment status`.

### Task 2: Parse issuer name and lines from the CFDI

**Files:**
- Modify: `src/features/invoices/cfdi.ts`, `src/features/invoices/cfdi.test.ts`

**Interfaces — Produces:** `ParsedCfdi` gains `issuerName: string | null` and `lines: CfdiLine[]`, with `CfdiLine = { description: string; quantity: string; unit: string | null; unitPrice: string; totalCents: number }`. `quantity` and `unitPrice` are the XML's decimal strings, untouched. `unit` is `Unidad`, falling back to `ClaveUnidad`.

- [ ] **Step 1: Write failing tests:** the existing full-object `toEqual` now includes `issuerName` and `lines`; a XML with one `Concepto` and one with three return one and three lines in order; `ValorUnitario="0.083333"` stays `"0.083333"`; a `Concepto` without `Descripcion` throws the existing invalid-file error; XML without `Emisor/@Nombre` gives `issuerName: null`.
- [ ] **Step 2:** `pnpm vitest run src/features/invoices/cfdi.test.ts` → FAIL.
- [ ] **Step 3:** Extend `parseCfdi`. `Concepto` can be an object or an array, so normalize with the file's existing `child`-style helpers.
- [ ] **Step 4:** Same command → PASS; `pnpm vitest run src/features/invoices` → PASS.
- [ ] **Step 5:** Commit `feat(invoices): read issuer name and lines from the CFDI`.

### Task 3: Storage, supplier domain and payment

**Files:**
- Modify: `src/features/invoices/storage.ts`, `src/features/invoices/domain.ts` (export `businessRfcs`)
- Create: `src/features/supplier-invoices/domain.ts`, `domain.test.ts`
- Test: `src/features/balance/expenses/actions.test.ts` (one case)

**Interfaces — Consumes:** `parseCfdi`, `businessRfcs`, `categoryShareFor(client, category)`, `expenseInputSchema`, `supplierInvoiceCoverage`.
**Produces:**
- `type InvoiceBucket = "customer-invoices" | "supplier-invoices"`; `storeInvoiceFile(bytes, kind, bucket?: InvoiceBucket)` and `invoiceFileUrl(path, bucket?: InvoiceBucket)`; default stays `"customer-invoices"`.
- `class SupplierInvoiceError extends Error`
- `type SupplierPaymentInput = { amountCents: number; spentAt: string; paymentMethod: "CASH" | "TRANSFER" | "CARD" | null; category?: ExpenseCategory }`
- `previewSupplierInvoice(input: { xml: Uint8Array }): Promise<{ cfdi: ParsedCfdi; supplierName: string; knownCategory: ExpenseCategory | null; warnings: string[] }>`
- `registerSupplierInvoice(input: { xml: Uint8Array; pdf?: Uint8Array; dueDate?: string | null; payment?: SupplierPaymentInput; actorId?: string }): Promise<{ invoiceId: string }>`
- `paySupplierInvoice(input: SupplierPaymentInput & { invoiceId: string; actorId?: string }): Promise<{ expenseId: string }>`
- `cancelSupplierInvoice(invoiceId: string): Promise<void>`

Rules: receiver must be in `businessRfcs()` (`El RFC receptor no pertenece al negocio.`); empty list → `Falta configurar los RFC del negocio.`; issuer in `businessRfcs()` → `Este RFC emisor es del negocio: es una factura de cliente, no de proveedor.`; duplicate active UUID → `Esta factura ya está registrada.`; a cancelled UUID is reactivated, replacing its lines and clearing `cancelledAt`. Supplier resolution: by `rfc`; else by exact `name` when that supplier has no `rfc` yet (assign it); else create with the XML's issuer name (or the RFC when absent), suffixing ` <RFC>` if the name is taken. `payment` in `registerSupplierInvoice` creates the linked expense in the same transaction; with no category given and none on the supplier: `Elige una categoría para registrar el pago.`. The expense uses `invoiceStatus: "INVOICED"`, the supplier's name and id, `partsSharePercent` from `categoryShareFor`, and `supplierInvoiceId`. Paying a cancelled invoice: `La factura está cancelada.`. A category chosen when the supplier has none is saved on the supplier.

- [ ] **Step 1: Write failing tests** (mock Prisma and storage as `src/features/invoices/domain.test.ts` does): each rule above; preview stores nothing; register stores lines in order; register with `payment` creates one expense linked to the new invoice for exactly the `amountCents` passed (the domain never infers it; the UI defaults it to the invoice total); pay with an amount above the pending balance succeeds; supplier resolution cases from Review Focus; in `expenses/actions.test.ts`, editing an expense keeps `supplierInvoiceId` (the `updateMany` data has no `supplierInvoiceId` key).
- [ ] **Step 2:** `pnpm vitest run src/features/supplier-invoices src/features/balance/expenses src/features/invoices` → FAIL.
- [ ] **Step 3:** Implement. Reuse `storeInvoiceFile` with the supplier bucket; reuse the Prisma error code `P2002` handling pattern from `src/features/invoices/domain.ts`.
- [ ] **Step 4:** Same command → PASS.
- [ ] **Step 5:** Commit `feat(supplier-invoices): register, pay and cancel supplier invoices`.

### Task 4: Routes and actions

**Files:**
- Create: `src/app/admin/(protected)/facturas/proveedores/subir/route.ts`, `route.test.ts`
- Create: `src/app/admin/(protected)/facturas/proveedores/[invoiceId]/[kind]/route.ts`, `route.test.ts`
- Create: `src/features/supplier-invoices/actions.ts`, `actions.test.ts`

**Interfaces — Consumes:** Task 3 domain functions.
**Produces:**
- `POST /admin/facturas/proveedores/subir`: multipart `xml`, `pdf?`, `dueDate?`, `confirm?`, and for payment `paid?=1`, `amount`, `spentAt`, `paymentMethod`, `category`. Without `confirm=1` returns `{ preview }`; with it re-reads the files and registers. Same size, PDF-header and error handling as `facturas/subir/route.ts`.
- `GET /admin/facturas/proveedores/{invoiceId}/{xml|pdf}`: redirect to the signed URL, 404 if missing.
- `cancelSupplierInvoiceAction(invoiceId: string)` and `paySupplierInvoiceAction(invoiceId: string, formData: FormData)`; both call `requireExpenseRole`, revalidate `/admin/facturas/proveedores` and `/admin/balance`. `pesosTextToCents` parses `amount`.

- [ ] **Step 1: Write failing tests:** role without access → 403; missing XML → 400; over 4 MB → `Los archivos pesan más de 4 MB.`; non-PDF → `El PDF no es válido.`; domain errors → 400 with their message; `paid=1` without a valid amount → 400 `Monto inválido`; actions require the role and revalidate both paths.
- [ ] **Step 2:** `pnpm vitest run "src/app/admin/(protected)/facturas/proveedores" src/features/supplier-invoices` → FAIL.
- [ ] **Step 3:** Implement, modeling on `facturas/subir/route.ts` and `facturas/[invoiceId]/[kind]/route.ts`.
- [ ] **Step 4:** Same command → PASS.
- [ ] **Step 5:** Commit `feat(supplier-invoices): upload, download, pay and cancel routes`.

### Task 5: Queries

**Files:**
- Create: `src/features/supplier-invoices/queries.ts`, `queries.test.ts`

**Interfaces — Produces:**
`listSupplierInvoices(input: { status: "all" | "pending" | "partial" | "paid" | "overdue"; search?: string; page: number }): Promise<{ rows: SupplierInvoiceRow[]; page: number; hasNextPage: boolean; pendingCents: number; bySupplier: Array<{ supplierId: string; supplierName: string; pendingCents: number; invoices: number }> }>` where `SupplierInvoiceRow = { id: string; supplierId: string; supplierName: string; label: string; issuedAt: Date; dueDate: Date | null; totalCents: number; paidCents: number; pendingCents: number; status: InvoiceStatus; overdue: boolean; hasPdf: boolean }`. `label` comes from `invoiceLabel` in `src/features/invoices/status.ts`.

shortcut: status is derived, so filter in memory after one `groupBy` of active expenses per invoice; revisit past ~500 active invoices. Page size 20. `pendingCents` and `bySupplier` cover every active invoice matching the filters, regardless of page, and exclude cancelled ones. Search matches supplier name, folio and UUID prefix. "Today" for overdue is the Mexico City date (`new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" })`, as the balance page does).

- [ ] **Step 1: Write failing tests:** each status filter; overdue filter; a soft-deleted expense (`deletedAt` set) does not cover; overpayment shows pending 0 and status PAID; cancelled invoices absent from rows and totals; `bySupplier` sums across pages and orders by pending descending; search by supplier name and folio.
- [ ] **Step 2:** `pnpm vitest run src/features/supplier-invoices/queries.test.ts` → FAIL.
- [ ] **Step 3:** Implement with `requireExpenseRole()`.
- [ ] **Step 4:** Same command → PASS.
- [ ] **Step 5:** Commit `feat(supplier-invoices): list invoices with what is owed per supplier`.

### Task 6: Suppliers page and tabs

**Files:**
- Create: `src/app/admin/(protected)/facturas/proveedores/page.tsx`, `page.test.tsx`
- Create: `src/features/supplier-invoices/components/supplier-invoice-list.tsx`, `src/features/invoices/components/invoices-tabs.tsx`
- Modify: `src/app/admin/(protected)/facturas/page.tsx`, its `page.test.tsx`

**Interfaces — Produces:** `InvoicesTabs({ active: "clientes" | "proveedores" })` linking to `/admin/facturas` and `/admin/facturas/proveedores`. `SupplierInvoiceList({ rows, payDialog, cancelAction })` where `payDialog: (row: SupplierInvoiceRow) => ReactNode` keeps Task 7's dialog out of this task.

The page reads `status`, `q`, `page` from search params as `facturas/page.tsx` does. Layout: `PageHeader` "Facturas" with subtitle "Lo que se debe a proveedores", `StatTile` "Por pagar" (`pendingCents`, tone warning), a block with `bySupplier` (supplier name and pending amount), filters `Todas / Pendientes / Parciales / Pagadas / Vencidas`, search, list with `Vencida` badge, XML and PDF links, and previous/next. Empty state: `Aún no hay facturas de proveedores.`

- [ ] **Step 1: Write failing tests:** page renders the pending total and per-supplier block; each filter link; overdue badge only on overdue rows; empty state; tabs mark the active one and appear on both pages; a role without expense access is redirected as the customers page does.
- [ ] **Step 2:** `pnpm vitest run "src/app/admin/(protected)/facturas" src/features/supplier-invoices` → FAIL.
- [ ] **Step 3:** Implement; follow `facturas/page.tsx` and `invoice-list.tsx` for structure and ui kit.
- [ ] **Step 4:** Same command → PASS.
- [ ] **Step 5:** Commit `feat(supplier-invoices): suppliers tab with what is owed`.

### Task 7: Upload and pay dialogs, guide

**Files:**
- Create: `src/features/supplier-invoices/components/supplier-invoice-upload-dialog.tsx`, `supplier-invoice-pay-dialog.tsx`, and a `.test.tsx` for each
- Modify: `src/app/admin/(protected)/facturas/proveedores/page.tsx`
- Create: `docs/product-guide/supplier-invoices.md`; modify `docs/product-guide/index.md`

**Interfaces — Consumes:** `POST /admin/facturas/proveedores/subir`, `paySupplierInvoiceAction`, `cancelSupplierInvoiceAction`.

Upload dialog, modeled on `invoice-upload-dialog.tsx`: XML and optional PDF, preview (supplier, folio, total, warnings), optional due date, a `Ya la pagué` checkbox revealing payment date (default today, Mexico City), amount (default the invoice total, editable), method and, when the preview's `knownCategory` is null, a required category. Pay dialog: amount defaults to the pending balance, date, method, category when unknown; submitting calls `paySupplierInvoiceAction` and shows `Pago registrado.` Both show server errors inline.

- [ ] **Step 1: Write failing tests:** preview then confirm flow posts twice with `confirm=1` the second time; `Ya la pagué` reveals the payment fields and omits them when unchecked; category required only when unknown; pay dialog defaults to the pending amount and allows a smaller one; server error shown.
- [ ] **Step 2:** `pnpm vitest run src/features/supplier-invoices/components` → FAIL.
- [ ] **Step 3:** Implement; write the guide page in Spanish (upload, cash vs credit purchases, paying, cancelling) and link it from the index.
- [ ] **Step 4:** `pnpm test:ui && pnpm typecheck && pnpm lint && pnpm build` → all pass.
- [ ] **Step 5:** Commit `feat(supplier-invoices): upload and pay dialogs with guide`.

## Release notes

Before release: `BUSINESS_RFCS` must already be set in Vercel (stage 1). Back up the database, then run the Production Release workflow, which applies the additive migration. Storage files are not covered by database backups: keep the current folder until stage 3.
