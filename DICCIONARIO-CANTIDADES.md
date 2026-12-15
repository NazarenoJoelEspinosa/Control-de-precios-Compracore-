# Cantidades del diccionario en nuevas comparaciones

Una base de cotización desconocida conserva la conversión confirmada de cada código proveedor y artículo propio. El valor de respaldo `1` no tiene prioridad sobre una relación aprendida `400 → 100`. La cantidad de embalaje sigue siendo un dato independiente.

Una columna de base conocida, una regla de base configurada o una columna explícitamente unitaria tienen procedencia registrada. Si contradicen una conversión aprendida, el caso queda en **Revisar cantidades** y muestra la base del Excel y la del diccionario. Elegir y guardar cantidades confirma la resolución para esa comparación; identificar por sí solo no aprueba el precio. La confirmación manual permite reconocer una variación real después de revisar las cantidades.

Las bases vacías o desconocidas se conservan en la vista previa con un aviso. Se intentan resolver con el diccionario y las cantidades declaradas. Si ninguno de los lados indica cantidad se aplica unidad → unidad; las bases desconocidas que sí se mencionan y los datos parciales sin resolver exigen revisión. La vista previa no presenta un precio por unidad calculado con un `1` artificial.

Los límites de aumento y baja se evalúan sobre el precio convertido, también al reutilizar el diccionario. Sólo los resultados sin problemas de identidad, moneda, cantidades o variación aparecen en **Listos para aprobar**.

## Comparación abierta

En resultados, usar **Resolver casos claros**. Aplica las conversiones confirmadas compatibles y calcula con las cantidades declaradas de ambos lados, incluyendo x100 y juegos de 10. Si no hay cantidades en ninguno de los lados, aplica la convención unidad → unidad para cualquier artículo identificado. Si sólo se conoce una cantidad mayor a uno, exige el dato pendiente. No usa el embalaje del proveedor como base del precio. Conserva aprobaciones, rechazos, precios editados y cantidades confirmadas manualmente en esta comparación. No modifica el diccionario ni mueve artículos que ya tienen otra relación activa. La escritura es atómica, repetirla no duplica resultados y se puede usar **Deshacer última acción**.

Los campos nuevos son opcionales: las listas anteriores se abren sin migración destructiva. Para registros antiguos, una base reconocible o una columna unitaria cuentan como información explícita; un `1` sin procedencia o con base desconocida conserva prioridad para el aprendizaje.

## Regresión y verificación

`ET-EMXS4511 → EMXS4511X100` recupera `400 → 100`, con la opción del proveedor para ignorar `ET-` habilitada. Con importe de prueba $4.000 y precio anterior $950, el resultado es $1.000 y +5,26%. Son importes de una prueba automatizada, no una lectura del Excel del usuario.

Las pruebas cubren base desconocida, conflicto explícito, columna unitaria sin doble división, límites después de convertir, aislamiento por presentación, recálculo repetido, conservación de decisiones, confirmación manual, deshacer y fallo de escritura. Incluyen la ficha de cantidades y flujos de importación, comparación y aprobación con IndexedDB de prueba. La comparación real del navegador se valida después de fusionar y publicar este cambio.


## Revisión sencilla de Pronor

Al procesar una lista nueva se aplican estas mismas reglas. El botón de la comparación abierta informa cuántos casos resolvió, cuántos siguen por revisar, cuántos precios están listos para aprobar y cuántos no cambiaron. Vuelve a Por revisar en esta pantalla y limpia los filtros para mostrar las decisiones restantes. Los motivos ocupan una línea debajo de cada resultado.

- `ET-EMXS4511 → EMXS4511X100`: reutiliza la base confirmada 400 y la presentación propia 100; un 1 de respaldo no la reemplaza.
- `ET-EHRR101 → EHRR101`: las descripciones de remachadora individual permiten 1 → 1. No se usa el parecido del precio para deducir cantidades.
- Un pack, unidad desconocida, base contradictoria o cambio excesivo después de convertir exige revisión explícita. Se distingue si falta confirmar la base del proveedor, la cantidad propia o ambas.

Para probar después de publicar: abrir la comparación activa de Pronor y pulsar **Resolver casos claros**. Revisar el resumen y las filas restantes; pasar a **Listos para aprobar** para decidir los precios. Una remachadora cuyo precio no cambió pasa a **Sin cambios**, que no necesita aprobación. El botón nunca aprueba precios ni modifica el diccionario. También se conserva Deshacer última acción.

Se consultaron los dos casos en la pantalla real de Pronor; las regresiones reproducen sus códigos, descripciones y presentaciones usando importes de prueba. La ejecución del botón sobre los datos reales queda para después de fusionar/publicar.


El recorrido completo, las funciones que calculan cada estado y su cobertura están documentados en [FLUJO-REVISION-POR-EXCEPCION.md](FLUJO-REVISION-POR-EXCEPCION.md).
