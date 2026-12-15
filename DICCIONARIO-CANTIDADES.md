# Cantidades del diccionario en nuevas comparaciones

Una base de cotización desconocida conserva la conversión confirmada de cada código proveedor y artículo propio. El valor de respaldo `1` no tiene prioridad sobre una relación aprendida `400 → 100`. La cantidad de embalaje sigue siendo un dato independiente.

Una columna de base conocida, una regla de base configurada o una columna explícitamente unitaria tienen procedencia registrada. Si contradicen una conversión aprendida, el caso queda en **Revisar cantidades** y muestra la base del Excel y la del diccionario. Elegir y guardar cantidades confirma la resolución para esa comparación; identificar por sí solo no aprueba el precio. La confirmación manual permite reconocer una variación real después de revisar las cantidades.

Las bases vacías o desconocidas se conservan en la vista previa con un aviso. Se intentan resolver con el diccionario; sin una relación confirmada, exigen revisar cantidades. La vista previa no presenta un precio por unidad calculado con un `1` artificial.

Los límites de aumento y baja se evalúan sobre el precio convertido, también al reutilizar el diccionario. Sólo los resultados sin problemas de identidad, moneda, cantidades o variación aparecen en **Listos para aprobar**.

## Comparación abierta

En resultados, usar **Recalcular pendientes con el diccionario**. Conserva aprobaciones, rechazos, precios editados y cantidades confirmadas manualmente en esta comparación. No modifica el diccionario ni mueve artículos que ya tienen otra relación activa. La escritura es atómica, repetirla no duplica resultados y se puede usar **Deshacer última acción**.

Los campos nuevos son opcionales: las listas anteriores se abren sin migración destructiva. Para registros antiguos, una base reconocible o una columna unitaria cuentan como información explícita; un `1` sin procedencia o con base desconocida conserva prioridad para el aprendizaje.

## Regresión y verificación

`ET-EMXS4511 → EMXS4511X100` recupera `400 → 100`, con la opción del proveedor para ignorar `ET-` habilitada. Con importe de prueba $4.000 y precio anterior $950, el resultado es $1.000 y +5,26%. Son importes de una prueba automatizada, no una lectura del Excel del usuario.

Las pruebas cubren base desconocida, conflicto explícito, columna unitaria sin doble división, límites después de convertir, aislamiento por presentación, recálculo repetido, conservación de decisiones, confirmación manual, deshacer y fallo de escritura. Incluyen la ficha de cantidades y flujos de importación, comparación y aprobación con IndexedDB de prueba. La comparación real del navegador se valida después de fusionar y publicar este cambio.
