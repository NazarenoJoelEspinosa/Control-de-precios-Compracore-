import { automaticPresentationConversion, missingQuantityReason } from "./automaticQuantities";
import { convertPresentationPrice } from "./presentationConversions";
import { priceIssue } from "./pricePolicy";
import type { PriceChange, PriceListItem, Product, Supplier } from "@/types/database";

export function supplierPresentationLimits(supplier?: Pick<Supplier, "presentation_increase_percent" | "presentation_decrease_percent"> | null) {
  const increase = supplier?.presentation_increase_percent;
  const decrease = supplier?.presentation_decrease_percent;
  return { increase: typeof increase === "number" && Number.isFinite(increase) && increase > 0 ? increase : 100,
    decrease: typeof decrease === "number" && Number.isFinite(decrease) && decrease > 0 && decrease < 100 ? decrease : 50 };
}

/** Aviso, no deducción de cantidades: duplicación o reducción a la mitad.
 * Una relación confirmada (incluso 1:1) resuelve el aviso para esa fila. */
export function presentationReviewReason(item: PriceListItem, product: Product | null, change?: Pick<PriceChange, "old_price" | "new_price" | "final_new_price"> & Partial<Pick<PriceChange, "status">> | null): string | null {
  if (product && item.quantity_review?.[product.id]) return item.quantity_review[product.id];
  const conversion = item.matched_presentations?.find(c => c.product_id === product?.id);
  if (conversion?.basis_conflict) return `Base del Excel: ${conversion.basis_conflict.imported} unidades; base del diccionario: ${conversion.basis_conflict.learned} unidades. Elegí la base correcta y confirmá las cantidades.`;
  if (item.price_basis && product && !item.matched_presentations?.some(c => c.product_id === product.id)) return automaticPresentationConversion(item, product) ? "Resolver casos claros aplica las cantidades detectadas sin aprobar el precio." : missingQuantityReason(item, product);
  if (item.match_state === "presentation_diff") return "El producto tiene una presentación distinta.";
  if (!product || item.match_state !== "safe" || (conversion && (!conversion.source || conversion.source === "confirmed")) || priceIssue(item, product)) return null;
  let quantityReason: string | null = null;
  if (item.review_policy === "exceptions_30") {
    // Quantities already taught in the dictionary do not require another confirmation.
    if (change?.status === "approved" || change?.status === "rejected") return null;
    if (conversion && ["automatic_unit", "automatic_quantity"].includes(conversion.source ?? "") && conversion.supplier_quantity !== conversion.own_quantity) {
      quantityReason = `Cantidades distintas sin confirmar: proveedor ${conversion.supplier_quantity} → mi presentación ${conversion.own_quantity}. Revisá o editá la conversión antes de aprobar.`;
    }
  }
  const old = change?.old_price ?? product.current_price;
  const incoming = change ? change.final_new_price ?? change.new_price : conversion && item.parsed_price !== null ? convertPresentationPrice(item.parsed_price, conversion.supplier_quantity, conversion.own_quantity) : item.parsed_price;
  if (!(old > 0) || incoming === null || incoming <= 0 || !Number.isFinite(old) || !Number.isFinite(incoming)) return quantityReason;
  const ratio = incoming / old;
  const increase = item.presentation_limits?.increase ?? 100, decrease = item.presentation_limits?.decrease ?? 50;
  const percent = (ratio - 1) * 100;
  const outside = item.review_policy === "exceptions_30" ? Math.abs(percent) > 30 + 1e-8 : percent >= increase - 1e-8 || -percent >= decrease - 1e-8;
  return outside ? `Diferencia grande después de convertir: ${percent > 0 ? "+" : ""}${percent.toLocaleString("es-AR", { maximumFractionDigits: 2 })}%; revisá cantidades o confirmá que el cambio de precio es real.` : quantityReason;
}
