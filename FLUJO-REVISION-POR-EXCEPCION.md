# Recorrido de un artículo y revisión por excepción

Se revisó el flujo existente antes de ampliar la resolución de cantidades. Se conservan el importador, el motor de identificación, el diccionario, las conversiones, la aprobación manual, la exportación y las transacciones de deshacer.

| Etapa | Código que la calcula o guarda | Datos y estados | Pruebas existentes |
| --- | --- | --- | --- |
| Leer archivo y columnas | `fileParsing.parseSpreadsheetFile`, `columnMapping`, `SupplierImport` | Hojas, filas de origen, códigos como texto y vista previa | `efepeFlow`, `SupplierImportBlockers`, `EfepeScreens` |
| Elegir e importar precio | `priceSelection.selectSupplierPrice`, `supplierImport.buildSupplierPreview` y `persistSupplierImport` | Oferta válida o neto de respaldo; moneda, formato numérico, importe original, base del precio y embalaje separados; lista `mapped` | `priceSelection`, `importMoney`, `efepeFlow` |
| Identificar mi artículo | `catalogMatching.selectCatalogCandidates`, `matching.matchItem`, `runMatchingForPriceList`, `pieceIdentity.comparePiece` | `matched_product_id`, candidatos, `match_level`, `match_state`: `safe`, `review`, `presentation_diff`, `not_found`; separación por proveedor | `matching`, `catalogMatching`, `codePrefixes`, `catalogOrientation`, `EfepeScreens` |
| Resolver cantidades | `dictionaryConversions.dictionaryLookup`, `presentationConversions.ruleConversion`, `automaticQuantities.automaticPresentationDecision` | Primero conversiones confirmadas compatibles; después cantidades declaradas; por último convención de unidad cuando no hay cantidades. Guarda `matched_presentations` o `quantity_review` | `dictionaryConversions`, `presentations`, `improvements`, `ResolveClearCases` |
| Calcular precio y variación | `presentationConversions.presentationChange` y `convertPresentationPrice` | Importe de origen × cantidad propia / cantidad cubierta por el precio proveedor. Conserva precisión hasta el redondeo final; crea `PriceChange.pending` | `presentations`, `efepeFlow`, `presentationReview` |
| Clasificar revisión | `pricePolicy.priceIssue`, `presentationReview.presentationReviewReason`, `resultFilters.resultStatus` | Identidad, precio/moneda, cantidades, límites después de convertir; `pending` se muestra como Listos para aprobar y `unchanged` como Sin cambios | `resultFilters`, `presentationReview`, `ResolveClearCases`, `exports` |
| Recalcular comparación abierta | `recalculateDictionary.resolveClearCases` | Aplica las mismas reglas desde Resolver casos claros; actualiza resultados y resumen en una transacción; conserva decisiones y permite deshacer | `dictionaryConversions`, `ResolveClearCases`, `variantsAndUndo` |
| Aprobar | `reviewActions.decidePriceChanges` | Exige identidad resuelta y relación activa, precio/moneda correctos y cantidades resueltas; cambia a `approved` sólo por decisión del usuario | `presentationReview`, `efepeFlow`, `variantsAndUndo` |
| Contar y exportar | `comparisonStats`, `exportResults`, `exportPriceLists` | Resumen por comparación y presentación; la lista de actualización usa `resultStatus === approved`, precio convertido/final y código propio; el detalle conserva avisos y origen | `exports`, `exportPriceLists` |

La ampliación se concentra en el lector de cantidades y la decisión automática. No reemplaza el motor de identidad ni crea otro estado paralelo para la pantalla o el Excel. `match_state` describe la identificación; `PriceChange.status` guarda la decisión de precio; `resultStatus` calcula el próximo paso visible. Un artículo identificado no es un precio aprobado.

## Reglas para todos los proveedores

1. Cantidades iguales: factor 1, incluyendo unidad, x100 y juego de 10.
2. Cantidades conocidas distintas: factor cantidad propia / base del precio. Una base explícita 1000 prevalece sobre el embalaje caja de 100; para una presentación propia x100, factor 0,1.
3. Conversión confirmada: conserva prioridad. Un 1 de respaldo sin procedencia no reemplaza una base aprendida 400. Una base explícita incompatible conserva ambos valores y exige revisión.
4. Sin cantidades en ambos lados: unidad → unidad para un artículo identificado, sin lista de herramientas ni nombres de proveedores. Una unidad explícita y una presentación sin indicación también admiten la convención de unidad. Si sólo se conoce una cantidad mayor que 1, la cantidad del otro lado sigue pendiente. Caja, juego o base desconocidos que sí se mencionan no cuentan como ausencia de información.
5. En comparaciones nuevas y al usar Resolver casos claros, las variaciones mayores al 30% (aumento o baja) se revisan después de convertir a la presentación propia. Exactamente 30% no activa el aviso. Una conversión nueva entre cantidades distintas también se revisa, aunque el precio varíe menos. Las conversiones confirmadas del diccionario se reutilizan sin otra revisión de cantidades; una base contradictoria o una variación mayor al 30% sí exige una decisión.
6. La confirmación manual en el editor permite pasar a Listos para aprobar, sin aprobar automáticamente. Una conversión del diccionario puede editarse desde el mismo editor si el usuario detecta un error. Los snapshots antiguos mantienen sus límites hasta recalcular sus pendientes; las decisiones de precio existentes se conservan.

Los códigos propios terminados en X100 y las presentaciones declaradas en descripción o unidad aportan cantidad; discrepancias entre esas fuentes exigen revisión. Las medidas como M6 x 100 mm o ¼″ no se convierten en cantidades de presentación. El embalaje del proveedor, por sí solo, no declara cuántas unidades cubre su precio.

## Verificación nueva

`exceptionReview.test.ts` recorre CSV → vista previa → persistencia → identificación → conversión → revisión → aprobación → Excel con dos proveedores independientes. Verifica iguales, distintos, sin cantidad, datos parciales, códigos x100, juegos, base 1000 con embalaje 100, precio unitario sin doble división, diccionario y conflicto, vínculos ambiguos, límites y precisión. Repite los mismos casos mediante Resolver casos claros en una comparación anterior y comprueba idempotencia. Verifica además el precio final y el motivo de revisión en el Excel.

Se amplían las regresiones anteriores según las nuevas reglas: cantidades declaradas se pueden calcular aunque una equivalencia antigua no tenga cantidades; eso no crea aprendizaje ni lo toma de otro proveedor. La prueba de reglas x1000/x10000 sigue comprobando que no se confunden, y ahora exige que x10000 use su cantidad real cuando ambas cantidades son conocidas.

Para probar después de publicar, abrir una comparación activa y usar Resolver casos claros. No hace falta cargar otra vez la lista. Los resueltos pasan a Listos para aprobar o Sin cambios; Por revisar muestra el motivo en una línea. Las comparaciones cerradas y las decisiones anteriores no se reescriben.

## Revisión de vínculos conocidos y precio

La revisión por pieza retoma un único vínculo seguro sin volver a identificarlo. Reconoce 6P y 10PCS como cantidades; «destornilladores» no activa los atributos de tornillería. El botón Resolver casos claros también está disponible en esta pantalla y conserva el filtro.

Para una comparación abierta anterior, usar Resolver casos claros para aplicar el criterio del 30% a sus pendientes. Las cantidades iguales resueltas quedan Listos para aprobar o Sin cambios; las distintas nuevas y las variaciones mayores al 30% aparecen en Revisar presentaciones, con el motivo y el editor existente. Las cantidades guardadas en el diccionario no se vuelven a pedir. La aprobación sigue siendo manual.

Regresiones adicionales: `KnownLinkReview.test.tsx`, `reviewPrice30.test.ts`, L6962 y las variantes de juegos de `exceptionReview.test.ts`.

## Prioridad del código y precio comparable

Para un vínculo único ya identificado por código (exacto, normalizado o alias habilitado), si no hay una conversión confirmada, el precio del proveedor es de la misma moneda y está dentro de ±30% del precio anterior, se acepta 1 → 1 aunque las cantidades inferidas de la descripción sean distintas o incompletas. Se registra `automatic_code_price`; no crea aprendizaje ni aprueba precios. El diccionario y las bases de precio explícitas conservan prioridad. Las diferencias reales de medidas/material, monedas o contenido de juegos no se ocultan.

La regla se usa al comparar una lista nueva y desde Resolver casos claros. En una comparación abierta se toma su precio anterior, aunque el catálogo se haya actualizado después. El usuario puede editar la relación con el editor existente. `sameCodePrice.test.ts` verifica límites, la fila de discos, diccionario, bases, identidades, repetición y deshacer.
