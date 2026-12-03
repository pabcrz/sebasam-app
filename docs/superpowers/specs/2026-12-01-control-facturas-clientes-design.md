# Control de facturas de clientes (etapa 1)

Fecha: 2026-12-01. Estado: **aprobado por el usuario el 2026-12-01**, incluidas las decisiones propuestas.

## Intención

Hoy las facturas y sus pagos viven en Excel, una libreta, WhatsApp y una carpeta. El software externo timbra, pero no dice qué factura está pagada. El objetivo es que el negocio tenga un registro que siga funcionando aunque cambien las personas.

El resultado de esta etapa: quien administra sube una factura, la liga a su nota y ve en todo momento cuáles están pendientes, parciales o pagadas, sin capturar el pago dos veces.

## Hoja de ruta

1. **Facturas de clientes (este documento).**
2. Facturas de proveedores y una vista sencilla para el patrón.
3. Timbrado desde el sistema con un PAC por API (issue #501), arranque de pendientes del Excel y respaldo de archivos.

El orden de las etapas 1 a 3 está acordado. La ubicación del arranque y del respaldo dentro de la etapa 3 es propuesta.

## Metas

- Subir el XML (obligatorio) y el PDF (opcional) de una factura ya timbrada.
- Llenar los datos de la factura a partir del XML.
- Dividir una nota en varias facturas (se conocen casos de 2, 3 y 4).
- Mostrar el estado de cada factura: pendiente, parcial o pagada.
- Registrar un pago eligiendo la factura, o dejar que el sistema lo aplique a la más antigua.
- Pago completo por defecto, con la opción de abonar.

## Fuera de alcance

- Timbrar o cancelar ante el SAT.
- Facturas de proveedores.
- Importar el Excel y capturar facturas sin nota en el sistema.
- Pantalla para ligar una factura a varias notas (el modelo de datos sí lo permite).
- Complementos de pago: solo se muestra que una factura es PPD.
- Contabilidad fiscal e impuestos por pagar; eso sigue con el contador.

## Antimetas

- Una segunda captura de pagos o un saldo distinto al de la nota.
- Marcar a mano una factura como pagada.
- Que quien captura necesite teclear datos que ya vienen en el XML.

## Restricciones

- El dinero sigue en `Payment` y `PaymentApplication`. No cambia cómo se calculan saldos, reversos ni correcciones.
- Archivos en un contenedor privado de Supabase Storage, con enlaces firmados de corta duración, como en `src/features/balance/expenses/receipts.ts`. Límite de 4 MB por archivo.
- Los respaldos de la base de datos de Supabase no incluyen los archivos. Hasta la etapa 3, el software externo y la carpeta actual se conservan como respaldo.
- Migración solo aditiva, según `docs/DATABASE_SAFETY.md`.
- Textos de interfaz en español de México.

## Enfoques

| Enfoque | A favor | En contra |
|---|---|---|
| **A. Estado calculado (elegido)** | Reversos y correcciones se reflejan solos; casi no toca la lógica del dinero | Se calcula al consultar; una factura nueva más antigua cambia el reparto automático |
| B. Reparto guardado por abono | Historial fijo de qué cubrió cada abono | Obliga a modificar registro, reverso y corrección de pagos |
| C. Marcar pagada a mano | Lo más simple | Dos fuentes de verdad, igual que hoy |

El usuario eligió **A**.

Para los archivos se descartó una carpeta de Drive: agrega otra integración y otros permisos, y un archivo puede moverse o borrarse sin que el sistema lo sepa.

## Diseño

### Datos

- **Factura**: UUID fiscal (único), serie, folio, fecha de emisión, RFC emisor, RFC y nombre del receptor, subtotal, total, impuestos retenidos, método de pago (`PUE` o `PPD`), ruta del XML, ruta del PDF, quién la subió y fecha de cancelación (opcional).
- **Liga factura-nota**: factura, `PayableNote` e importe en centavos que corresponde a esa nota. Una pareja factura-nota no se repite. En esta etapa cada factura tiene una sola liga y su importe es el total de la factura.
- **`Payment`**: referencia opcional a la factura elegida.

### Cálculo del estado

Es una función pura. Para cada nota:

1. Toma sus facturas no canceladas, ordenadas por fecha de emisión y luego por serie y folio.
2. Toma sus aplicaciones de pago vigentes (sin reverso, de pagos `PAID` sin reverso).
3. Primera pasada: cada aplicación cuyo pago eligió una factura de esa nota la cubre hasta su importe pendiente.
4. Segunda pasada: lo no elegido y los sobrantes cubren las facturas de la más antigua a la más nueva.
5. Lo que sobre corresponde a la parte de la nota sin facturar.

Estado: **Pendiente** (nada cubierto), **Parcial** (cubierto menos que el total) o **Pagada** (cubierto el total).

Ejemplo, nota de $12,000 con tres facturas de $4,000 (A1, A2, A3):

| Abonos | A1 | A2 | A3 |
|---|---|---|---|
| $4,000 sin elegir | Pagada | Pendiente | Pendiente |
| $4,000 a A2 | Pendiente | Pagada | Pendiente |
| $6,000 a A2 | Parcial ($2,000) | Pagada | Pendiente |
| $6,000 sin elegir | Pagada | Parcial ($2,000) | Pendiente |

Reglas derivadas:

- Si un pago se corrige, el pago de reemplazo conserva la factura elegida.
- Si la elección apunta a una factura cancelada o de otra nota (por ejemplo, al aplicar saldo a favor), el importe se reparte en automático.

### Flujo: de la nota a la factura

El flujo actual es cotización, trabajo y nota. En la nota, que todavía se puede editar, se confirma si el cliente quiere factura.

1. La nota se marca "Requiere factura" (propuesta). Mientras no tenga facturas que cubran su total, aparece como **Por facturar**.
2. Solo una nota con IVA admite facturas. Hoy la mayoría de las notas salen con IVA, pero algunas no.
3. Si una nota sin IVA pide factura, primero se agrega el IVA con "Corregir nota". El sistema lo explica en lugar de agregar el IVA por su cuenta.
4. Con el IVA confirmado, se factura en el software externo y se sube el XML.

Si una nota con facturas se corrige y pierde el IVA o su total queda por debajo de lo facturado, el sistema avisa. Los pagos ya registrados siguen las reglas actuales de corrección; quien implemente debe comprobar con una prueba que agregar IVA a una nota con abonos deja el saldo correcto.

### Subir una factura

1. Desde el detalle de una nota con cuenta por cobrar e IVA, "Agregar factura".
2. El servidor lee el XML. Acepta CFDI 4.0, de tipo ingreso, en MXN y timbrado. Rechaza lo demás con un mensaje claro. La lectura no resuelve entidades externas ni DTD.
3. Rechaza un UUID ya registrado e indica en qué nota está.
4. Rechaza un RFC emisor que no sea del negocio.
5. Muestra los datos leídos para confirmar.
6. Avisa, sin bloquear, si el RFC receptor no coincide con el perfil fiscal del cliente o si la suma de facturas supera el total de la nota.

Una factura mal ligada o cancelada ante el SAT se marca como cancelada en el sistema. No se borra. El sistema no consulta su estado en el SAT. Volver a subir el mismo UUID sobre una factura cancelada la reactiva con la liga nueva.

### Pantallas

- **Detalle de nota**: sección "Facturas" con folio, importe, estado, archivos y "Facturado $X de $Y".
- **Registrar abono**: selector "Aplicar a", con "Automático: la más antigua" por defecto y las facturas con pendiente. Al elegir una, el monto se llena con su pendiente. Sin facturas, el diálogo queda como hoy.
- **Lista "Facturas"**: filtros por facturar, pendiente, parcial y pagada; búsqueda por cliente y folio; total por cobrar facturado.

### Permisos

Propuesta: ver, subir y cancelar facturas para `SUPER_ADMIN`, `ADMIN` y `ADMIN_ASSISTANT`. Registrar pagos conserva sus permisos actuales.

## Pruebas

- La función de cálculo, con los ejemplos de la tabla, reversos, facturas canceladas y nota parcialmente facturada.
- Lectura del XML: un CFDI válido, versión o tipo no admitidos, sin timbre, UUID repetido y XML malicioso.
- Los permisos de cada acción y que los flujos de pago actuales no cambien.

Los XML de prueba usan datos ficticios.

## Decisiones propuestas por revisar

- Solo se ligan facturas a notas que ya tienen cuenta por cobrar e IVA.
- La marca "Requiere factura" y el estado "Por facturar".
- El IVA se agrega con la corrección de nota actual, no de forma automática.
- El XML es obligatorio y el PDF opcional.
- Exceder el total de la nota avisa, no bloquea.
- Permisos como se describen arriba.

## Retenciones

No se conoce ningún caso (usuario, 2026-12-01). Si una factura retiene impuestos, el cliente paga menos que subtotal más IVA.

- La factura guarda el importe retenido que indica el XML.
- "Facturado $X de $Y" suma total más retenciones, para que la nota cuadre.
- El estado de la factura se calcula contra su total, que es lo que se cobra.
- El sistema avisa que la nota conservará como saldo el importe retenido.

Cerrar ese saldo queda fuera de esta etapa, porque toca la lógica del dinero. Se diseña cuando aparezca el primer caso, con el contador. Una retención no se registra como pago recibido.

## A criterio de quien implemente

- Nombres de modelos, rutas y ubicación en la navegación.
- Biblioteca para leer el XML.
- Dónde se configuran los RFC emisores del negocio.
