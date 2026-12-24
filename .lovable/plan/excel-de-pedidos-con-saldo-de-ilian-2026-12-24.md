# Excel de pedidos con saldo de Ilian

## Entregable
Crear `pedidos_pendientes_ilian_2026-12-24.xlsx` en Files con todos los pedidos activos de Ilian que tienen saldo pendiente según los pagos registrados en la app.

La consulta actual arroja **13 pedidos** con un saldo total de **$10.050.505,46**. Estas cifras se actualizarán al generar el archivo para que el reporte corresponda al momento de entrega.

## Contenido
- Hoja **Resumen**: total de pedidos, valor de los pedidos, pagos registrados, saldo pendiente y agrupación por estado.
- Hoja **Pedidos con saldo**: código, cliente, marca, producto, cantidad, fecha del pedido, fecha requerida, estado de producción, despacho, facturación, valor total, pagos registrados, saldo, número de pagos y comprobantes disponibles.
- Señal especial para pedidos marcados como pagados que todavía presentan diferencia entre el total y los pagos registrados, para que Contabilidad los revise sin cambiarlos automáticamente.
- Nota de criterio: saldo = valor total del pedido menos pagos registrados; se excluyen los pedidos cancelados.

## Verificación
- Comparar los totales del Excel con una consulta resumida de la base de datos.
- Revisar los 13 códigos actuales y las diferencias de MW-IH-00637, MW-IH-00479 y MW-IH-00478.
- Recalcular las fórmulas, comprobar que no haya errores y revisar la presentación del archivo antes de adjuntarlo.

No se modificarán pedidos, pagos, facturas ni estados; será únicamente un reporte de consulta.
