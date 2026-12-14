# Revisión de listas por pieza

El recorrido es **Cargar lista → Verificar importación → Identificar artículos → Confirmar presentaciones → Aprobar precios**.

## Cómo probar

1. Crear una comparación y cargar la exportación propia de OneSoft.
2. Elegir la hoja del proveedor. Mapear Código principal y Código alternativo; los códigos se conservan como texto, incluido el formato visible de celdas Excel con ceros iniciales.
3. Elegir Precio unitario o Precio cotizado. En precio cotizado, mapear Base de cotización: Unidades = 1 y UN.01000 = 1000. El embalaje es informativo. Los valores desconocidos exigen indicar una cantidad o aceptar expresamente la omisión.
4. Revisar los contadores, el detalle de errores y los conflictos por código. Elegir una versión cuando hay datos diferentes. Las filas idénticas no se duplican. El informe queda disponible en resultados.
5. Abrir Revisar piezas y vínculos. La ficha reúne presentaciones con la misma descripción de pieza, quitando el sufijo xU/x100. Permite ver las descripciones originales y los atributos en paralelo. Confirmar cantidades y usar Guardar vínculo y seguir.
6. Para corregir una relación, elegir Todas / reemplazar vínculo. Revisar Vínculo actual, Nuevo vínculo y presentaciones afectadas. Reemplazar vínculo y seguir deja una sola relación activa por artículo propio. La barra Deshacer restaura relaciones, resultados, aprobaciones y memoria.
7. Revisar por familia: enseñar C/RED-FRE → C/REDONDA ZN. Seleccionar pares compatibles con medidas completas. Los ambiguos y los incompatibles se revisan individualmente. Guardar el lote no aprueba precios.
8. En resultados, aprobar los precios pendientes. Una importación nueva exige cantidades confirmadas, incluso si el precio parece similar.
9. Agregar complemento reutiliza la misma vista previa. Muestra nuevas, idénticas y modificadas. Los importes modificados quedan pendientes y las aprobaciones previas se conservan en el historial del complemento y del precio. Repetir el mismo complemento no modifica nada.

## Casos incluidos

- Respaldo 118.196.1001 y conservación de puntos, barras, guiones y ceros.
- 173380,64 / 1000 frente a la columna unitaria 173,38; embalaje x100 independiente. 398,37 por unidad × 100 = 39837.
- Parker 65PF806 / 65PF832: 4,2 mm equivale a Nº8; ¼ y 1¼ conservan largos diferentes.
- 5521308 redonda zincada frente a A021308/1 fresada. Precio idéntico no las vuelve equivalentes.
- Familia de 108 presentaciones sintéticas, múltiples candidatos y atributos faltantes.
- Reemplazo, deshacer, complemento repetido, aprobación previa y rollback ante fallo de escritura.
- Backups v1/v2 y configuraciones antiguas sin los campos nuevos.

## Compatibilidad y límites

Los nuevos campos son opcionales. No se cambia la versión de IndexedDB ni se borra o transforma masivamente el trabajo anterior. Se reutilizan productos, equivalencias, presentaciones, aprobación, backup y deshacer.

Los códigos guardados antes como números y sin formato no pueden recuperar ceros que el archivo anterior ya perdió. En comparaciones antiguas sin base de cotización se conservan las cantidades existentes; al enseñar un vínculo se confirma la cantidad manualmente.

La extracción de atributos es conservadora y cubre las familias de los casos de prueba. Una medida no interpretada se muestra para revisión individual; nunca se usa el precio como identidad. La agrupación utiliza la descripción de pieza sin el sufijo de presentación y mantiene las medidas.

Se observaron los contadores de la comparación de trabajo (281/293 identificados, 248 aprobados). No se modificó esa comparación ni se obtuvo una copia completa de su IndexedDB. Se verificaron las 293 filas del CSV de análisis y sus 108 presentaciones C/RED-FRE. Con los candidatos registrados en ese CSV, 101 presentaciones tienen una propuesta compatible de cabeza redonda y 7 pasan a revisión individual porque sólo aparece cabeza fresada. No se usa este CSV como sustituto del Excel original de precios. La validación automática usa casos representativos y datos sintéticos; falta repetir la importación con el Excel original completo y una copia del backup real.

La prueba del asistente se abrió en Chrome local. La selección automatizada de archivos quedó bloqueada por la configuración de acceso a archivos de la extensión. Se verificaron en Chrome las pantallas normales de revisión y aprobación con una comparación sintética independiente: Tab/Enter, xU/x100, diferencias Parker, lote de familia, aprobación separada, reemplazo con excepción y Deshacer restaurando un precio aprobado. No se observaron errores de consola en esos recorridos. Las pruebas de componentes también ejercitan la vista previa y el complemento.
