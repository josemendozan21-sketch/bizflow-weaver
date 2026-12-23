# Anexos opcionales al crear pedidos

## Alcance
Agregar a **Nuevo Pedido**, para **Magical Warmers y Sweatspot**, dos cargas opcionales junto al soporte de pago inicial que ya existe:

- **Anexo de factura electrónica**: imagen o PDF.
- **Comprobante del saldo**: imagen o PDF.

El soporte del anticipo conserva su funcionamiento actual. Los nuevos campos estarán disponibles en los formularios de creación de ambas marcas y se copiarán a todas las líneas que pertenezcan al mismo pedido cuando este tenga varios productos.

## Comportamiento acordado
- La factura quedará únicamente como documento adjunto. No cambiará el estado de facturación ni completará automáticamente número, fecha o valor; Contabilidad seguirá revisándola y confirmando esos datos.
- El comprobante del saldo quedará únicamente como documento adjunto. No registrará un abono, no alterará el saldo ni marcará el pago como completo.
- Ninguno de los dos anexos modificará comisiones. El pago del saldo y sus efectos seguirán registrándose mediante **Registrar abono**.
- Si un archivo seleccionado no se puede subir, se informará el error y no se creará el pedido con ese anexo omitido silenciosamente.
- Los anexos quedarán visibles para consulta en el detalle del pedido y junto a los soportes existentes, sin confundirlos con pagos ya registrados.

## Cambios técnicos
- Añadir a `orders` la columna nullable `balance_payment_proof_url` para guardar el soporte del saldo sin insertar una fila en `order_payments` ni activar los cálculos de recaudo.
- Reutilizar `orders.invoice_file_url` para el anexo de factura, sin modificar `invoice_status`, `invoice_number`, `invoice_date` ni `invoice_amount`.
- Guardar el comprobante del saldo en `payment-proofs` y la factura en `invoice-files`, usando rutas identificables por pedido o envío.
- Ampliar las políticas de almacenamiento para que el asesor pueda subir la factura únicamente dentro de su propia carpeta; Contabilidad y administración conservarán sus permisos actuales.
- Actualizar los tipos de `Order`, los formularios de creación y las vistas de detalle de Ventas y Contabilidad para guardar y abrir los nuevos anexos.
- Mantener intactos los importes, el anticipo, el estado de pago, las etapas de producción, las reservas y la lógica de comisiones.

## Verificación
- Pruebas de la regla de negocio: adjuntar factura o saldo no cambia facturación, abonos, saldo, pago completo ni comisiones.
- Comprobar la creación con ninguno, uno y ambos anexos, en Magical y Sweatspot, incluido un pedido con varias líneas.
- Confirmar que un asesor puede subir y consultar sus anexos, pero no escribir en la carpeta de otro usuario.
- Verificar que Contabilidad ve los documentos y continúa confirmando manualmente los datos de facturación.
- Revisar los formularios en 390, 768 y 1280 px sin desplazamiento horizontal de la página.