import { parsePriceBase, isUnitPriceColumn } from "./supplierImport";
import { baseCode } from "./codePrefixes";
import { learnedPresentations } from "./presentationConversions";
import type { Equivalence, PresentationConversion, PriceListItem } from "@/types/database";

/** Old lists stored an artificial 1 without recording where it came from. */
export function explicitPriceBase(item: PriceListItem): number | null {
  const basis = item.price_basis;
  if (!basis || basis.quantity_source === "unknown") return null;
  const explicit = basis.quantity_source || parsePriceBase(basis.original_base) !== null || isUnitPriceColumn(item.source_price_column);
  return explicit && Number.isFinite(basis.quoted_quantity) && basis.quoted_quantity > 0 ? basis.quoted_quantity : null;
}

export function dictionaryConversions(item: PriceListItem, equivalences: Equivalence[], activeIds: Set<string>, ignorePrefix = false): PresentationConversion[] {
  const matching = equivalences.filter(e => e.supplier_code === item.supplier_code ||
    (ignorePrefix && baseCode(e.supplier_code) === baseCode(item.supplier_code)));
  const grouped = learnedPresentations(matching, activeIds);
  const byProduct = new Map<string, PresentationConversion>();
  for (const entries of grouped.values()) for (const c of entries) {
    const prior = byProduct.get(c.product_id);
    if (prior && (prior.supplier_quantity !== c.supplier_quantity || prior.own_quantity !== c.own_quantity)) {
      throw Error("El diccionario tiene cantidades contradictorias para el mismo artículo. Revisá sus equivalencias.");
    }
    byProduct.set(c.product_id, c);
  }
  return resolveDictionaryBase(item, [...byProduct.values()]);
}

export function resolveDictionaryBase(item: PriceListItem, conversions: PresentationConversion[]): PresentationConversion[] {
  const imported = explicitPriceBase(item);
  return conversions.map(c => ({ product_id: c.product_id, supplier_quantity: imported ?? c.supplier_quantity,
    own_quantity: c.own_quantity, source: "dictionary",
    ...(imported !== null && imported !== c.supplier_quantity ? { basis_conflict: { imported, learned: c.supplier_quantity } } : {}),
  }));
}

/** Build once for a whole list; avoid scanning the dictionary for every supplier row. */
export function dictionaryLookup(equivalences: Equivalence[], activeIds: Set<string>, ignorePrefix = false) {
  const key = (code: string) => ignorePrefix ? baseCode(code) : code;
  const grouped = new Map<string, Equivalence[]>();
  for (const e of equivalences) {
    const code = key(e.supplier_code), entries = grouped.get(code) ?? [];
    entries.push(e); grouped.set(code, entries);
  }
  return (item: PriceListItem) => dictionaryConversions(item, grouped.get(key(item.supplier_code)) ?? [], activeIds, ignorePrefix);
}
