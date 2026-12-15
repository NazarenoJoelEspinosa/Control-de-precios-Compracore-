import { canonicalHeader } from "./normalize";
import { suggestColumnMapping, type ColumnMapping } from "./columnMapping";
import type { SourceRow } from "@/types/database";

export interface CatalogColumnMapping extends ColumnMapping { discount?: string }
export function suggestCatalogColumnMapping(headers: string[]): CatalogColumnMapping {
  const discount = headers.find(header => ["descuento", "descuento compra", "descuento proveedor", "descuento aplicado", "dto", "dcto", "bonificacion"].includes(canonicalHeader(header)) || /^desc(?:uento)?\.?\s*(?:1\s*)?%$/i.test(header.trim()));
  return { ...suggestColumnMapping(headers.filter(h => h !== discount)), ...(discount ? { discount } : {}) };
}
/** Informational only. Keep chains and original percentage formatting; never change a price. */
export function catalogDiscount(row: Record<string, unknown>, column?: string, source?: SourceRow): string | null {
  if (!column || row[column] === null || row[column] === undefined || String(row[column]).trim() === "") return null;
  const raw = row[column];
  const formatted = source?.formatted?.[column];
  return typeof raw === "number" && formatted?.includes("%") ? formatted.trim() : String(raw).trim();
}
