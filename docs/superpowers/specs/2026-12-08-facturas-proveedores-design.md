# Facturas de proveedores y cuentas por pagar (etapa 2, proyecto 1 de 3)

Fecha: 2026-12-08. Estado: **borrador pendiente de aprobación del usuario**.

## Intención

Hoy no existe una gestión central de egresos. Quien ayuda con las facturas solo ve lo facturado; el efectivo y lo que no se factura no queda registrado y se olvida. El usuario sabe que debe pagar, por ejemplo, 50,000 pesos, pero no sabe cuánto corresponde a cada proveedor.

El resultado de este proyecto: quien administra sube la factura de un proveedor, ve en todo momento cuánto se le debe a cada uno, y registra el pago ligándolo a esa factura sin capturar el dinero dos veces. Las compras de contado y sin factura siguen funcionando como hoy.

Los proveedores facturan a crédito de hecho: a veces se paga al comprar y a veces un mes después, aunque se procura ir al día. Los tres casos deben caber.

## Hoja de ruta de la etapa 2

La etapa 2 se partió en tres proyectos, cada uno apoyado en el anterior:

1. **Facturas de proveedores y cuentas por pagar (este documento).**
2. Catálogo de piezas con costo unitario, tomado de los renglones del XML y ligado a cotizaciones y notas.
3. Inventario: existencias, momento en que se descuentan, merma.

La vista sencilla para el patrón queda fuera de estos tres y se diseña aparte.

## Metas

- Subir el XML (obligatorio) y el PDF (opcional) de una factura recibida de un proveedor.
- Llenar los datos de la factura a partir del XML, incluido el proveedor.
- Mostrar el estado de cada factura: pendiente, parcial o pagada, calculado a partir de los gastos ligados.
- Mostrar cuánto se debe en total y por proveedor, con fecha límite opcional y aviso de vencida.
- Registrar un pago como un Gasto ligado a la factura: monto pendiente por defecto, con la opción de abonar.
- Compras de contado: subir la factura y registrar su pago en un solo paso.
- Guardar los renglones del XML (descripción, cantidad, unidad, costo unitario) para el proyecto 2.

## Fuera de alcance

- Catálogo de piezas e inventario (proyectos 2 y 3).
- Vista del patrón.
- Leer el buzón de correo para importar facturas solas.
- Notas de crédito y facturas de egreso, complementos de pago (se muestra que la factura es PPD), validar la factura ante el SAT.
- Pagar al proveedor desde el sistema.
- Cambiar cómo se calcula la utilidad.

## Antimetas

- Una segunda captura de pagos: el dinero que sale sigue siendo un `Expense`.
- Marcar a mano una factura como pagada.
- Que el costo se cuente dos veces en la utilidad (al llegar la factura y al pagarla).
- Que quien captura teclee datos que ya vienen en el XML.

## Restricciones

- El dinero sigue en `Expense`. No cambia `profit.ts` ni la regla de que un costo cuenta en la fecha en que se paga (`spentAt`).
- Reutilizar lo de la etapa 1: lector de CFDI (`src/features/invoices/cfdi.ts`), tolerancia de un peso (`INVOICE_TOLERANCE_CENTS`), almacenamiento privado con enlaces firmados de un minuto, límite de 4 MB por archivo.
- Solo CFDI 4.0 de ingreso en pesos, como en la etapa 1. El receptor debe ser un RFC del negocio (`BUSINESS_RFCS`); aquí el emisor es el proveedor.
- Migración solo aditiva, según `docs/DATABASE_SAFETY.md`.
- Permisos: lo capturan los roles que hoy capturan gastos (`requireExpenseRole`). Quien captura no ve utilidad ni el reparto entre mano de obra y refacciones.
- Textos de interfaz en español de México.

## Enfoques

| Enfoque | A favor | En contra |
|---|---|---|
| A. Ampliar `Expense` con estado, fecha límite y XML | Lo más chico | Sin abonos parciales; no sirve para guardar renglones |
| B. Factura de proveedor con pagos propios | Abonos y renglones | Dos conceptos de dinero que se pueden contar doble en la utilidad |
| **C. Factura como documento; el pago sigue siendo un `Expense` ligado (elegido)** | No duplica dinero; mismo patrón que la etapa 1; sirve para renglones | Hay que ligar el pago a la factura |

El usuario eligió **C** el 2026-12-08.

## Diseño

### Datos

- `SupplierInvoice`: `uuid` único, `series`, `folio`, `issuedAt`, `issuerRfc`, `issuerName`, `subtotalCents`, `totalCents`, `withheldCents`, `paymentMethod` (PUE/PPD), `dueDate` opcional, `xmlPath`, `pdfPath`, `uploadedById`, `cancelledAt`, y `supplierId` hacia `ExpenseSupplier`.
- `SupplierInvoiceLine`: `invoiceId`, `description`, `quantity` (decimal), `unit`, `unitPriceCents`, `totalCents`, `sortOrder`. Se guardan tal cual vienen; el proyecto 2 los interpreta.
- `Expense` gana `supplierInvoiceId` opcional. Varios gastos pueden ligar a una misma factura, lo que permite abonos.
- `ExpenseSupplier` gana `rfc` opcional y único. Al registrar una factura se busca el proveedor por RFC; si no existe, por nombre exacto (y se le asigna el RFC); si tampoco, se crea con el nombre del emisor.

### Estado, derivado y no guardado

Cobertura de una factura = suma de los `Expense` no eliminados ligados a ella. Pagada cuando faltan a lo más `INVOICE_TOLERANCE_CENTS`; parcial si hay cobertura pero falta más; pendiente si no hay ninguna. Una factura cancelada no aparece en lo que se debe. Un gasto eliminado deja de cubrir y la factura vuelve a mostrar su saldo.

### Flujos

1. **Subir factura.** Diálogo con XML y PDF opcional. Vista previa con los datos leídos y las advertencias que no bloquean (por ejemplo, total distinto al esperado). Fecha límite opcional. Casilla "Ya la pagué" con método de pago: si se marca, en la misma transacción se crea el `Expense` ligado por el total.
2. **Pagar una factura pendiente.** Abre el formulario de gasto ya llenado: proveedor, categoría que ese proveedor suele usar, "Con factura", monto igual al saldo y la factura ligada. Se puede cambiar el monto para abonar.
3. **Ver lo que se debe.** En `/admin/facturas` una pestaña **Proveedores** junto a la de clientes: total pendiente, lista agrupada por proveedor, filtros por estado y aviso de vencida.
4. **Cancelar o reactivar.** Igual que en la etapa 1: la cancelación es lógica y subir de nuevo el mismo UUID reactiva la factura.
5. **Duplicados.** El `uuid` es único; si ya existe y está activa, el mensaje dice dónde está registrada.

### Utilidad

Sin cambios. Una factura sin pagar no cuenta como costo; el costo entra al pagarse, con la regla de mes que ya usa Balance.

## Decisiones mías, para que las revises

- La pestaña de proveedores vive en `/admin/facturas`, no en Balance.
- Los permisos son los de capturar gastos. Quien captura sí ve "lo que se debe", porque son hechos y no utilidad.
- Se reutiliza `BUSINESS_RFCS` como lista de receptores válidos.
- Los renglones se guardan desde ahora aunque se usen hasta el proyecto 2.
- La fecha límite es opcional y no se infiere del XML.
- Si el proveedor es nuevo y no tiene categoría, quien captura la elige al pagar; no se adivina.
- El gasto creado desde "Ya la pagué" respeta el tope de monto de `expenseInputSchema`; una factura mayor se rechaza con el mismo mensaje de gastos.

## Pendiente para quien construya

Nombres exactos de rutas y componentes, texto de mensajes de error, y la lista de pruebas por unidad. Orden sugerido de entregas: 1) datos y lector, 2) alta de factura y estado, 3) pantalla de proveedores y pago ligado.
