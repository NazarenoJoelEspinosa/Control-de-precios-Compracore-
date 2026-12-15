# Comparación de precios netos y descuentos

El campo Descuento es opcional tanto en el catálogo OneSoft como en la lista del proveedor. Se reconocen Descuento, Dto, Dcto, Bonificación y Desc. 1%. Se conservan los valores originales, los ceros y el formato porcentual nativo de Excel; una celda vacía sigue siendo un dato no informado.

## Elegir cómo viene cada precio

En cada importación hay tres opciones, recordadas por proveedor y separadas entre OneSoft y la lista nueva:

- **Descuento sólo informativo:** conserva el precio, como en las versiones anteriores.
- **El precio está antes del descuento:** calcula el neto y conserva el importe de lista original para auditar la cuenta.
- **El precio ya es neto:** no descuenta nuevamente.

El cálculo acepta porcentajes simples (9, 9%, 12,5%) y descuentos sucesivos (10+5). En 10+5 se multiplica por 0,90 y por 0,95; el descuento efectivo es 14,5%, no 15%. Porcentajes inválidos y celdas vacías impiden aplicar el descuento. Si los vacíos realmente significan cero, el usuario puede confirmarlo con una casilla que se recuerda; no se inventa ese significado sin confirmación.

Las ofertas seleccionadas se toman como netas por defecto. Una casilla específica permite aplicar además el descuento si la oferta también está antes del descuento. Cuando la oferta está vacía o vale cero, se conserva el respaldo al precio normal y se aplica el tratamiento elegido para ese precio.

## Cuentas y estados

El precio actual del producto es el importe de comparación. Cuando se aplica el descuento de OneSoft, el bruto queda en `price_before_discount`, el descuento original en `discount` y la elección en `discount_mode`. La lista nueva conserva bruto en `price_basis.original_amount` y, cuando corresponde, neto sin redondear en `price_basis.net_amount`. La conversión de presentación se hace sobre ese neto y redondea al final. Reprocesar o resolver pendientes no vuelve a descontar.

Ejemplo de prueba: OneSoft lista 1000, descuento 9%, anterior neto 910. Proveedor lista 1000, descuento 8,8%, nuevo neto 912. Variación real +0,22%. La comparación de descuentos muestra que cambió de 9% a 8,8%. También distingue mismo descuento, descuentos equivalentes y dato no informado; nunca deduce el descuento del proveedor a partir de la variación de precio.

La pantalla, los límites del proveedor, la revisión de presentaciones y la aprobación usan el mismo importe neto. Ningún precio se aprueba automáticamente. La selección informativa conserva las cuentas anteriores. Los cambios de descuento en un complemento dejan el nuevo importe pendiente y mantienen el registro de la aprobación previa.

## Excel y actualización de OneSoft

Con esta opción los importes aprobados que exporta CompraCore son **netos de comparación**. El Excel los identifica expresamente como netos y avisa que no se les debe aplicar otra vez el descuento en OneSoft. La hoja Detalle completo conserva lista original OneSoft, descuentos de ambos lados, comparación de condiciones, importe original del proveedor y neto antes de convertir la presentación.

Si el campo Precio de OneSoft espera un bruto y mantiene otro campo de descuento activo, no se debe pegar allí el neto y dejar que se descuente de nuevo. Esta mejora compara y exporta datos revisables; no modifica OneSoft ni decide cómo importar sus campos. Sin activar la comparación neta, los formatos de exportación anteriores se mantienen.

## Cómo probar y compatibilidad

Al cargar la próxima exportación de OneSoft, elegir Descuento y El precio está antes del descuento si corresponde. Revisar el neto de la vista previa. En la lista nueva elegir su columna y tratamiento según sea bruto o neto. La comparación muestra anterior de lista, anterior de comparación, precio nuevo y condiciones de descuento.

Las comparaciones existentes y las aprobaciones no se recalculan silenciosamente. Para usar esta base nueva se cargan los archivos con la elección explícita; la renovación del catálogo sigue requiriendo cerrar comparaciones abiertas. Los campos son opcionales y los backups anteriores conservan su interpretación.
