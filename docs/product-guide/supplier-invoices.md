# Facturas de proveedores

En **Facturas → Proveedores** se ve cuánto se le debe a cada proveedor. La usan los mismos roles que capturan gastos.

## Subir una factura

1. Toca **Subir factura** y elige el XML que envió el proveedor. El PDF es opcional.
2. Toca **Revisar factura** y confirma que el proveedor, el folio y el total sean correctos. Todavía no se guarda nada.
3. Si tiene fecha límite de pago, captúrala.
4. Toca **Confirmar factura**.

Solo se aceptan facturas CFDI 4.0 de ingreso en pesos, emitidas a un RFC del negocio. Una factura que emitió el negocio es de cliente y se sube desde la nota.

## Compras de contado y a crédito

- **De contado:** antes de confirmar, marca **Ya la pagué**. Se registra la factura y su gasto en un solo paso.
- **A crédito:** confirma sin marcarlo. La factura queda **Pendiente** hasta que registres el pago.

Lo que se compra sin factura se sigue capturando en **Balance → Gastos**. Las compras **con factura** se pagan desde esta pantalla: si también las capturas en Gastos, se cuentan dos veces. Al revisar un XML, la app avisa si en Gastos ya hay un gasto con factura por el mismo monto; si es la misma compra, bórralo ahí y registra el pago desde la factura.

## Pagar

Toca **Pagar** en la factura. El monto empieza en el saldo pendiente; cámbialo para abonar. El pago queda como un gasto "Con factura" y cuenta en la utilidad en la fecha en que se paga, no cuando llega la factura.

El estado se calcula solo con los gastos ligados: **Pendiente**, **Parcial** o **Pagada** (con un peso de tolerancia). Si borras un gasto, el saldo vuelve a aparecer. Si la app dice que el saldo cambió, cierra, revisa la factura y vuelve a pagar solo si todavía se debe. **Vencida** indica que pasó la fecha límite y no está pagada.

## Cancelar

**Cancelar** quita la factura de lo que se debe. No la cancela ante el SAT y los pagos ya registrados se conservan en Gastos. Si subes de nuevo el mismo XML, la factura se reactiva.

Los respaldos de la base de datos no incluyen los archivos XML y PDF: conserva también tu carpeta actual.
