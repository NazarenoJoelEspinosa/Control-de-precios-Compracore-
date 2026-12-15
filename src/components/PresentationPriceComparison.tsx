import type { PriceListItem, Product } from "@/types/database";
import { convertPresentationPrice } from "@/lib/presentationConversions";
import { formatPrice } from "@/lib/normalize";
/** El porcentaje compara importes de la misma presentación y moneda. Nunca identifica la pieza. */
export default function PresentationPriceComparison({ product, item, supplierQuantity, ownQuantity, compact = false }: {
  product: Product; item: PriceListItem; supplierQuantity?: number; ownQuantity?: number; compact?: boolean;
}) {
  let price: number | null = null, issue = "";
  if (item.parse_error || item.parsed_price === null || !Number.isFinite(item.parsed_price)) issue = "Precio del proveedor sin validar.";
  else if (item.currency_error || item.supplier_currency === null) issue = item.currency_error || "Falta confirmar la moneda.";
  else if (item.supplier_currency && item.supplier_currency !== product.currency) issue = "Monedas distintas: confirmá la moneda antes de comparar precios.";
  else try { price = convertPresentationPrice(item.parsed_price, supplierQuantity ?? NaN, ownQuantity ?? NaN); }
  catch { issue = "Confirmá las cantidades para ver el porcentaje."; }
  const difference = price === null ? null : Math.round((price - product.current_price) * 100) / 100;
  const percent = difference !== null && product.current_price > 0 && Number.isFinite(product.current_price) ? difference / product.current_price * 100 : null;
  const percentText = percent === null ? "Sin precio anterior para calcular %" :
    (percent > 0 ? "+" : "") + percent.toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + "%";
  const tone = percent !== null && percent > 0 ? "text-danger-500" : percent !== null && percent < 0 ? "text-success-500" : "text-steel-700";
  return <div role="group" aria-label={(compact ? "Precio candidato " + item.supplier_code + " para " : "Precio para mi presentación ") + product.code}
    className={compact ? "mt-1 text-xs" : "mt-2 rounded border border-teal-100 bg-white p-2 text-sm"}>
    {price === null ? <p className="text-xs text-steel-600">{compact && <b>{product.code}: </b>}{issue}</p> : compact ?
      <p><b>{product.code}:</b> {formatPrice(price, product.currency)} · <strong className={tone}>{percentText}</strong></p> :
      <>{product.discount !== null && product.discount !== undefined && <p className="text-xs text-steel-600">Descuento OneSoft{product.discount_mode === "before_discount" ? " (aplicado)" : product.discount_mode === "net" ? " (ya incluido)" : " (informativo)"}: {product.discount}</p>}{product.price_before_discount !== undefined && <p className="text-xs text-steel-600">Precio de lista OneSoft: {formatPrice(product.price_before_discount, product.currency)}</p>}<p>Precio anterior de comparación: <b>{formatPrice(product.current_price, product.currency)}</b></p>
        <p>Precio nuevo para mi presentación: <b>{formatPrice(price, product.currency)}</b></p>
        <p className={"mt-1 font-semibold " + tone}>Variación: {difference !== null ? formatPrice(difference, product.currency) : "—"} · {percentText}</p>
      </>}
  </div>;
}
