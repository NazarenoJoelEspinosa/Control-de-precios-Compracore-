import { priceIssue } from "./pricePolicy";
import { baseCode } from "./codePrefixes";
import { normalizeCodeForMatch } from "./normalize";
import { explicitPriceBase } from "./dictionaryConversions";
import { ownQuantity, supplierPresentationQuantity, type QuantityReading } from "./presentationQuantity";
import type { PresentationConversion, PriceListItem, Product } from "@/types/database";

export interface QuantityDecision { conversion: PresentationConversion | null; reason: string | null }
/** The user accepts same-code comparable prices as evidence for a 1:1 presentation.
 * Dictionary conversions are applied by callers first; this never learns or approves a price. */
export function codePriceConversion(item: PriceListItem, product: Product): PresentationConversion | null {
  if (!["safe", "presentation_diff"].includes(item.match_state) || item.matched_product_id !== product.id ||
      !["exact_code", "normalized_code", "code_prefix", "equivalence"].includes(item.match_level ?? "")) return null;
  const ownCode = normalizeCodeForMatch(product.code), incomingCode = normalizeCodeForMatch(item.supplier_code);
  if (!ownCode || !incomingCode || (ownCode !== incomingCode && !(item.match_level === "code_prefix" && baseCode(product.code) === baseCode(item.supplier_code)))) return null;
  if (priceIssue(item, product) || item.supplier_currency !== product.currency || !(product.current_price > 0) ||
      !Number.isFinite(product.current_price) || item.parsed_price === null || !(item.parsed_price > 0)) return null;
  const base = explicitPriceBase(item), own = ownQuantity(product), supplier = supplierPresentationQuantity(item);
  // A price-base column is authoritative; only quantities guessed from descriptions may be overridden.
  if (base !== null && (base !== 1 || (own.quantity !== null && own.quantity !== 1))) return null;
  if (base === null && item.price_basis?.original_base?.trim()) return null;
  if ((own.dimension || supplier.dimension) && own.dimension !== supplier.dimension) return null;
  if (own.contents !== undefined && supplier.contents !== undefined && own.contents !== supplier.contents) return null;
  if (Math.abs(item.parsed_price / product.current_price - 1) > 0.3 + 1e-10) return null;
  return { product_id: product.id, supplier_quantity: 1, own_quantity: 1, source: "automatic_code_price" };
}
export function automaticPresentationDecision(item: PriceListItem, product: Product): QuantityDecision {
  const declared = declaredQuantityDecision(item, product);
  if (declared.conversion && declared.conversion.supplier_quantity === declared.conversion.own_quantity) return declared;
  const byCodeAndPrice = codePriceConversion(item, product);
  return byCodeAndPrice ? { conversion: byCodeAndPrice, reason: null } : declared;
}
function declaredQuantityDecision(item: PriceListItem, product: Product): QuantityDecision {
  if (!["safe", "presentation_diff"].includes(item.match_state) || item.matched_product_id !== product.id) return { conversion: null, reason: "Falta confirmar qué artículo corresponde antes de resolver sus cantidades." };
  if (item.match_state === "presentation_diff" && !["exact_code", "normalized_code", "equivalence", "code_prefix"].includes(item.match_level ?? "")) return { conversion: null, reason: "Falta confirmar el vínculo del artículo; una presentación parecida no confirma su identidad." };
  const own = ownQuantity(product), base = explicitPriceBase(item);
  const describedSupplier = supplierPresentationQuantity(item);
  if (base === null && item.price_basis?.original_base?.trim() && describedSupplier.commercialSet) return { conversion: null, reason: `Base «${item.price_basis.original_base}» sin interpretar; confirmá cuántos juegos cubre el precio del proveedor.` };
  if (own.commercialSet && describedSupplier.commercialSet && own.contents !== undefined && describedSupplier.contents !== undefined && own.contents !== describedSupplier.contents) {
    return { conversion: null, reason: `Contenido distinto: mi juego tiene ${own.contents} piezas y el proveedor ${describedSupplier.contents}. Confirmá qué juego corresponde; el contenido no se convierte como unidades sueltas.` };
  }
  if (!!own.commercialSet !== !!describedSupplier.commercialSet) {
    return { conversion: null, reason: "Falta confirmar si ambos precios corresponden al juego completo o a piezas sueltas." };
  }
  const supplier: QuantityReading = base !== null ? { quantity: base, indicated: true, dimension: supplierPresentationQuantity({ ...item, supplier_description: "", price_basis: undefined }).dimension } : supplierPresentationQuantity(item);
  let ownCount = own.quantity, supplierCount = supplier.quantity;
  if (own.reason && ownCount === null) return { conversion: null, reason: `Mi presentación: ${own.reason}` };
  if (supplier.reason && supplierCount === null) return { conversion: null, reason: `Proveedor: ${supplier.reason} Confirmá cuántas unidades cubre el precio${ownCount === null ? " y cuántas incluye tu presentación" : ""}.` };
  if (own.dimension || supplier.dimension) {
    if (own.dimension !== supplier.dimension) return { conversion: null, reason: "Las unidades de medida no coinciden; confirmá la conversión en una misma unidad base." };
  }
  // Absence is the user's unit convention, not a number imported as an artificial 1.
  if (!own.indicated && !supplier.indicated) { ownCount = 1; supplierCount = 1; }
  else if (!own.indicated && supplierCount === 1 && !supplier.dimension) ownCount = 1;
  else if (!supplier.indicated && ownCount === 1 && !own.dimension) supplierCount = 1;
  if (supplierCount === null && ownCount === null) return { conversion: null, reason: "Falta confirmar cuántas unidades cubre el precio del proveedor y cuántas incluye tu presentación." };
  if (supplierCount === null) return { conversion: null, reason: `Falta confirmar cuántas unidades cubre el precio del proveedor; tu presentación es x${ownCount}.` };
  if (ownCount === null) return { conversion: null, reason: `El precio proveedor cubre ${supplierCount} unidad(es); falta confirmar cuántas unidades incluye tu presentación.` };
  return { conversion: { product_id: product.id, supplier_quantity: supplierCount, own_quantity: ownCount,
    source: supplierCount === 1 && ownCount === 1 ? "automatic_unit" : "automatic_quantity" }, reason: null };
}
export function automaticPresentationConversion(item: PriceListItem, product: Product): PresentationConversion | null {
  return automaticPresentationDecision(item, product).conversion;
}
/** Compatibility for the previous unit-only helper. */
export function automaticUnitConversion(item: PriceListItem, product: Product): PresentationConversion | null {
  const c = automaticPresentationConversion(item, product);
  return c?.supplier_quantity === 1 && c.own_quantity === 1 ? c : null;
}
export function missingQuantityReason(item: PriceListItem, product: Product): string {
  return automaticPresentationDecision(item, product).reason ?? "Resolver casos claros aplica las cantidades detectadas sin aprobar el precio.";
}
