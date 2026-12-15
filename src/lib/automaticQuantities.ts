import { explicitPriceBase } from "./dictionaryConversions";
import { ownPresentationQuantity } from "./pieceIdentity";
import { stripAccents } from "./normalize";
import type { PresentationConversion, PriceListItem, Product } from "@/types/database";

const unitLabel = /^(?:X\s*)?(?:1|U|UN|UNI|UNID\.?|UNIDAD(?:ES)?|PZA|PIEZA)$/i;
const unitText = /\b(?:POR\s+UNIDAD|X\s*(?:U|UNID(?:AD)?|UNIDAD))\b/i;
// Only individual tools, never screws, consumables, assortments or unspecified articles.
const individualTool = /^\s*(REMACHADORA|TALADRO|AMOLADORA|MARTILLO|PINZA|ALICATE|TENAZA|CUTTER|SERRUCHO|SOPLETE|ENGRASADOR|ACEITERA|PALA|MORSA|DESTORNILLADOR|LLAVE|PISTOLA|CUCHARA|BARRETA|TIJERA|MOCHILA|BOLSO|CARGADOR|BATERIA|COMPRESOR)\b/i;
function packaged(text: string): boolean {
  return /\b(?:PACK|CAJA|BOLSA|BULTO|LOTE|DOCENA|JUEGO|SET|KIT|SURTIDO|BLISTER|ROLLO|BOBINA|PAR)\b/i.test(text) ||
    /\b(?:X\s*(?:[2-9]|\d{2,})\s*(?:U\b|UN\b|UNID|UNIDAD)|\d+\s*(?:UNIDADES|UNID\.?|PCS|PIEZAS)\b|CANT\.?\s*\d+)/i.test(text) ||
    /\bX\s*(?:[2-9]|\d{2,})\s*[*.)]*\s*$/i.test(text);
}
function unitEvidence(description: string, unit: string, family: string | undefined): boolean {
  const text = stripAccents(description);
  if (packaged(text)) return false;
  if (unit.trim()) return unitLabel.test(unit.trim());
  return unitText.test(text) || !!family && individualTool.exec(text)?.[1].toUpperCase() === family;
}

/** No price proximity and no default 1 are evidence of identity or quantity. */
export function automaticUnitConversion(item: PriceListItem, product: Product): PresentationConversion | null {
  if (item.match_state !== "safe") return null;
  const ownFamily = individualTool.exec(stripAccents(product.description))?.[1].toUpperCase();
  const supplierFamily = individualTool.exec(stripAccents(item.supplier_description))?.[1].toUpperCase();
  const family = ownFamily === supplierFamily ? ownFamily : undefined;
  const base = explicitPriceBase(item);
  const unknownLabel = item.price_basis?.quantity_source === "unknown" && !!item.price_basis.original_base?.trim();
  if ((base !== null && base !== 1) || unknownLabel) return null;
  if (!unitEvidence(product.description, product.unit, family)) return null;
  // A unit-price column is explicit even if packaging is also described.
  if (base === 1 && item.supplier_unit.trim() && !unitLabel.test(item.supplier_unit.trim())) return null;
  if (base !== 1 && !unitEvidence(item.supplier_description, item.supplier_unit, family)) return null;
  return { product_id: product.id, supplier_quantity: 1, own_quantity: 1, source: "automatic_unit" };
}

export function missingQuantityReason(item: PriceListItem, product: Product): string {
  const base = explicitPriceBase(item);
  const ownClear = ownPresentationQuantity(product) !== null || unitEvidence(product.description, product.unit, individualTool.exec(stripAccents(product.description))?.[1].toUpperCase());
  if (item.price_basis?.original_base?.trim() && base === null) return `Base del proveedor «${item.price_basis.original_base}» sin resolver: confirmá cuántas unidades cubre el precio${ownClear ? "." : " y cuántas incluye tu presentación."}`;
  if (base !== null && !ownClear) return `El precio proveedor cubre ${base} unidad(es); falta confirmar cuántas unidades incluye tu presentación.`;
  if (base !== null) return `El precio proveedor cubre ${base} unidad(es); confirmá la conversión hacia tu presentación.`;
  return ownClear ? "Falta confirmar cuántas unidades cubre el precio del proveedor." : "Falta confirmar cuántas unidades cubre el precio del proveedor y cuántas incluye tu presentación.";
}
