# Descuento opcional de OneSoft

Al cargar el catálogo, seleccionar **Descuento (opcional)** o dejar **No cargar descuento**. Se sugieren encabezados como Descuento, Dto, Dcto y Bonificación. Desc% no se confunde con la descripción. La selección, incluida la decisión de no cargarlo, se recuerda por proveedor y no altera el mapeo de precios de su lista.

Se conserva el dato original como texto informativo: 10%, 10+5 o un número. En Excel se respeta el formato porcentual de la celda (0,1 con formato 10% se muestra como 10%). No se deduce un porcentaje a partir de un número sin formato ni se calcula un descuento compuesto. Una celda vacía es Sin dato; cero es un dato válido.

El descuento aparece junto al precio anterior en la comparación, en su detalle y en la ficha de precios. Si no se cargó ningún descuento, la tabla conserva su diseño anterior. La hoja Detalle completo del Excel agrega el dato; las hojas limpias de actualización mantienen sus columnas.

No modifica precios, identificación, cantidades, variaciones o aprobación. Esto evita descontar otra vez un importe que OneSoft ya podría haber exportado neto. Las comparaciones guardadas y los backups anteriores siguen abriendo; los nuevos conservan el dato en los productos y en la instantánea del catálogo.

Si una importación posterior omite la columna, se quita el descuento anterior de los artículos renovados para no mostrarlo como vigente. En sublistas, los artículos no incluidos conservan sus datos. La renovación del catálogo sigue requiriendo finalizar las comparaciones abiertas del proveedor, como antes.
