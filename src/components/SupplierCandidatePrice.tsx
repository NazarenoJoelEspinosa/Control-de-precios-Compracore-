import { formatPrice } from "@/lib/normalize";
import type { PriceListItem } from "@/types/database";

/** Supplier amount before presentation conversion, visible even when quantities are unresolved. */
export default function SupplierCandidatePrice({ item }: { item: PriceListItem }) {
  const valid = !item.parse_error && item.parsed_price !== null && Number.isFinite(item.parsed_price) && item.parsed_price > 0;
  const currency = item.supplier_currency;
  const amount = valid ? currency ? formatPrice(item.parsed_price!, currency) : item.parsed_price!.toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 6 }) : item.raw_price || "Sin importe";
  return <div className="mt-2 rounded bg-steel-50 px-2 py-1 text-sm" aria-label={"Precio del proveedor " + item.supplier_code}>
    <p>{item.discount_applied ? "Precio neto proveedor" : "Precio proveedor"}: <b className="mono-num">{amount}</b></p>
    {!valid && <p className="text-xs text-amber-600">{item.parse_error || "Precio sin validar."}</p>}
    {(!currency || item.currency_error) && <p className="text-xs text-amber-600">{item.currency_error || "Moneda por confirmar."}</p>}
    {item.discount_applied && item.price_basis && currency && <p className="text-xs text-steel-600">Lista: {formatPrice(item.price_basis.original_amount, currency)} · descuento {item.discount}</p>}
    <p className="text-xs text-steel-600">Importe del proveedor, antes de convertir a tu presentación.</p>
  </div>;
}
