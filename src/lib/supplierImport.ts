import { catalogDiscount } from "./catalogDiscount";
import { discountedAmount } from "./discounts";
import { getDB, newId, nowISO } from "./db";
import { parseDecimal } from "./normalize";
import { importCurrency, type ImportMoneyOptions } from "./importMoney";
import { selectSupplierPrice } from "./priceSelection";
import type { ParsedFile } from "./fileParsing";
import type { ColumnMapping } from "./columnMapping";
import type { DiscountMode, Currency, ImportReportRow, PriceListItem, SourceRow, SupplierColumnConfig } from "@/types/database";

export interface SupplierImportOptions {
  discountMode?: DiscountMode;
  emptyDiscountIsZero?: boolean;
  discountOffers?: boolean;
  useAlternateForConflicts?: boolean;
  ambiguousCodes?: string[];
  mode: "unit" | "quoted";
  baseRules: Record<string, number>;
}
export type ImportRow = ImportReportRow & { index: number; item?: PriceListItem; conflictKey?: string };
export type ConflictChoices = Record<string, number>;
function sourceCode(row: Record<string, unknown>, column?: string, source?: SourceRow): string {
  const raw = row[column ?? ""];
  return String(typeof raw === "number" ? source?.formatted?.[column ?? ""] ?? raw : raw ?? "").trim();
}
export function isUnitPriceColumn(column?: string): boolean { return /unitari|por\s+unidad(?:es)?\b/i.test(column ?? ""); }
export function parsePriceBase(raw: unknown, rules: Record<string, number> = {}): number | null {
  const key = String(raw ?? "").trim();
  const override = rules[key];
  if (override !== undefined) return Number.isFinite(override) && override > 0 ? override : null;
  if (/^(unidades?|u|un|xu|kilogramos?|kg|metros?|m)$/i.test(key)) return 1;
  const match = key.match(/^UN\.(\d+)$/i);
  if (match) { const n = Number(match[1]); return n > 0 ? n : null; }
  // Bases numéricas sólo son cantidades explícitas, nunca separadores de miles inferidos.
  if (/^\d+$/.test(key)) { const n = Number(key); return n > 0 ? n : null; }
  return null;
}
function packaging(description: string, raw: unknown): number | null {
  const text = String(raw ?? "").trim();
  if (text) return /^\d+$/.test(text) && Number(text) > 0 ? Number(text) : null;
  const match = description.match(/\(\s*cant(?:idad)?\.?\s*[:.]?\s*(\d+)\s*\)/i);
  return match ? Number(match[1]) : null;
}
export function importFingerprint(item: PriceListItem): string {
  return JSON.stringify([item.supplier_code, item.supplier_description, item.supplier_unit, item.supplier_brand,
    item.parsed_price, item.supplier_currency, item.price_basis?.quoted_quantity ?? 1, item.price_basis?.packaging_quantity ?? packaging(item.supplier_description, ""), item.price_source ?? "normal", item.discount ?? null, item.discount_mode ?? "informative", item.discount_applied ?? false, item.price_basis?.quantity_source === "unknown" ? "unknown" : item.price_basis?.quantity_source || parsePriceBase(item.price_basis?.original_base) !== null || isUnitPriceColumn(item.source_price_column) ? "explicit" : "unknown"]);
}
export function buildSupplierPreview(parsed: ParsedFile, mapping: ColumnMapping, money: ImportMoneyOptions,
  options: SupplierImportOptions, currency: Currency, choices: ConflictChoices = {}): ImportRow[] {
  const rows: ImportRow[] = parsed.rows.map((row, index) => {
    const source = parsed.sources?.[index] ?? { sheet: parsed.sheetName ?? "Hoja 1", row: parsed.headerRowIndex + index + 2 };
    const primary = sourceCode(row,mapping.code,source), alternate = sourceCode(row,mapping.alternateCode,source);
    const knownAmbiguous = options.useAlternateForConflicts && options.ambiguousCodes?.includes(primary);
    const code = knownAmbiguous ? alternate || primary : primary || alternate;
    const result: ImportRow = { source, code, original: row, index, status: "valid", reason: "" };
    if (knownAmbiguous && !alternate) return { ...result, status: "error", reason: "El código principal " + primary + " ya se confirmó como ambiguo. Falta su código alternativo para conservar la identidad de esta fila." };
    if (!code) return { ...result, status: "omitted", reason: "Sin código principal ni alternativo." };
    try {
      const description = String(row[mapping.description ?? ""] ?? "").trim();
      if (!description) throw Error("Falta la descripción.");
      const selected = selectSupplierPrice(row, mapping, money.preferOffer, money.numberFormat);
      if (selected.error) throw Error(selected.error);
      const amount = parseDecimal(selected.raw, money.numberFormat, false);
      if (amount === null || !Number.isFinite(amount) || amount <= 0) throw Error("El precio debe ser mayor que cero.");
      const discount = catalogDiscount(row, mapping.discount, source);
      const applyDiscount = options.discountMode === "before_discount" && (selected.source !== "offer" || options.discountOffers === true);
      if (options.discountMode === "before_discount" && !mapping.discount) throw Error("Elegí la columna Descuento para calcular el precio neto del proveedor.");
      const netAmount = discountedAmount(amount, discount, applyDiscount ? "before_discount" : "informative", options.emptyDiscountIsZero);
      if (netAmount <= 0) throw Error("El precio neto del proveedor debe ser mayor que cero.");
      const importedCurrency = importCurrency(selected.raw, row[mapping.currency ?? ""], currency, money);
      if (importedCurrency.error) throw Error(importedCurrency.error);
      const originalBase = String(row[mapping.base ?? ""] ?? "").trim();
      const quotedBase = mapping.base ? parsePriceBase(originalBase, options.baseRules) : options.mode === "unit" ? 1 : null;
      const unknownBase = !quotedBase && !(options.mode === "unit" && isUnitPriceColumn(mapping.price));
      if (options.mode === "quoted" && quotedBase !== null && quotedBase > 1 && isUnitPriceColumn(mapping.price)) throw Error("La columna elegida indica precio unitario y la base indica varias unidades. Elegí Precio unitario para evitar dividir dos veces.");
      const packed = packaging(description, row[mapping.packaging ?? ""]);
      if (mapping.packaging && String(row[mapping.packaging] ?? "").trim() && !packed) throw Error("Cantidad de embalaje inválida.");
      const quantity = options.mode === "unit" ? 1 : quotedBase ?? 1;
      result.item = {
        id: newId(), price_list_id: "", supplier_code: code, supplier_description: description,
        supplier_unit: String(row[mapping.unit ?? ""] ?? "").trim(), supplier_brand: String(row[mapping.brand ?? ""] ?? "").trim(),
        supplier_currency: importedCurrency.currency, raw_price: String(selected.raw), price_source: selected.source,
        source_price_column: selected.column, parsed_price: netAmount, parse_error: null, discount, discount_mode: options.discountMode ?? "informative", discount_applied: applyDiscount,
        price_basis: { quantity_source: unknownBase ? "unknown" : options.mode === "quoted" ? "column" : mapping.base || isUnitPriceColumn(mapping.price) ? "unit_price" : "unknown", mode: options.mode, quoted_quantity: quantity, original_base: originalBase,
          packaging_quantity: packed, original_amount: amount, ...(applyDiscount ? { net_amount: netAmount } : {}), unit_price: netAmount / quantity },
        source_row: source, code_source: primary && !knownAmbiguous ? "primary" : "alternate",
        match_state: "not_found", match_level: null, match_score: null, matched_product_id: null,
        raw_data: row, created_at: nowISO(),
      };
      result.status = primary && !knownAmbiguous ? "valid" : "alternate";
      result.reason = knownAmbiguous ? "Se conserva el código alternativo aprendido porque " + primary + " es un código principal ambiguo." : primary ? "" : "Se usa el código alternativo porque el principal está vacío.";
      if (result.item.price_basis?.quantity_source === "unknown") result.reason += ` Base de cotización vacía o desconocida: «${originalBase}». Se resolverá con el diccionario o las presentaciones al comparar; si falta información quedará en Revisar cantidades. El 1 es sólo un respaldo.`;
    } catch (e) { result.status = "error"; result.reason = e instanceof Error ? e.message : "Fila inválida"; }
    return result;
  });
  if (options.useAlternateForConflicts && mapping.alternateCode) {
    const groups = new Map<string, ImportRow[]>();
    for (const row of rows) if (row.item) { const group = groups.get(row.code) ?? []; group.push(row); groups.set(row.code, group); }
    for (const [primaryCode, group] of groups) {
      if (new Set(group.map(r => importFingerprint(r.item!))).size < 2) continue;
      const alternatives = group.map(r => {
        const raw = r.original[mapping.alternateCode!];
        return String(typeof raw === "number" ? r.source.formatted?.[mapping.alternateCode!] ?? raw : raw ?? "").trim();
      });
      if (alternatives.some(code => !code)) continue;
      // Un alternativo compartido por dos versiones distintas no resuelve el conflicto.
      const meanings = new Map<string, Set<string>>();
      group.forEach((r,index) => { const set = meanings.get(alternatives[index]) ?? new Set<string>(); set.add(importFingerprint(r.item!)); meanings.set(alternatives[index],set); });
      if ([...meanings.values()].some(set => set.size > 1)) continue;
      group.forEach((row,index) => {
        row.code = alternatives[index]; row.item!.supplier_code = row.code; row.item!.code_source = "alternate";
        row.status = "alternate"; row.reason = "El código principal " + primaryCode + " se repite con datos distintos; se conserva esta fila con su código alternativo " + row.code + ".";
      });
    }
  }
  const byCode = new Map<string, ImportRow[]>();
  for (const row of rows) if (row.item) { const group = byCode.get(row.code) ?? []; group.push(row); byCode.set(row.code, group); }
  for (const [code, group] of byCode) {
    const unique = new Map<string, ImportRow>();
    for (const row of group) {
      const fingerprint = importFingerprint(row.item!);
      if (unique.has(fingerprint)) { row.status = "identical"; row.reason = `Idéntica a la fila ${unique.get(fingerprint)!.source.row}; no se duplica.`; }
      else unique.set(fingerprint, row);
    }
    const variants = [...unique.values()];
    const values = (row: ImportRow) => ({ "Descripción": row.item!.supplier_description, "Precio": row.item!.parsed_price, "Base": row.item!.price_basis?.quoted_quantity, "Embalaje": row.item!.price_basis?.packaging_quantity, "Unidad": row.item!.supplier_unit, "Marca": row.item!.supplier_brand, "Moneda": row.item!.supplier_currency });
    const differences = variants.length > 1 ? Object.keys(values(variants[0])).flatMap(key => {
      const distinct = [...new Set(variants.map(row => String(values(row)[key as keyof ReturnType<typeof values>] ?? "sin informar")))];
      return distinct.length > 1 ? [key + ": " + distinct.join(" / ")] : [];
    }).join(" · ") : "";
    if (unique.size > 1) for (const row of unique.values()) {
      row.conflictKey = code;
      row.status = choices[code] === row.index ? "selected" : "conflict";
      row.reason = choices[code] === undefined ? "Mismo código con datos distintos. Elegí una fila; las otras se omitirán." :
        choices[code] === row.index ? "Versión elegida para este código." : "Versión descartada al resolver el conflicto.";
      row.reason += " Difieren: " + differences;
    }
  }
  return rows;
}
export function acceptedImportRows(rows: ImportRow[]): ImportRow[] {
  return rows.filter(r => r.item && ["valid", "alternate", "selected"].includes(r.status));
}
export function importReport(rows: ImportRow[]): ImportReportRow[] {
  return rows.map(({ source, code, original, status, reason }) => ({ source, code, original, status, reason }));
}
export function mappingFromConfig(config: SupplierColumnConfig | undefined, headers: string[], suggested: ColumnMapping): ColumnMapping {
  if (!config) return suggested;
  const columns: ColumnMapping = { code: config.code_column ?? undefined, alternateCode: config.alternate_code_column ?? undefined,
    description: config.description_column ?? undefined, price: config.price_column ?? undefined, offerPrice: config.offer_price_column ?? undefined,
    unit: config.unit_column ?? undefined, brand: config.brand_column ?? undefined, ean: config.ean_column ?? undefined,
    discount: config.discount_column ?? undefined, currency: config.currency_column ?? undefined, base: config.base_column ?? undefined, packaging: config.packaging_column ?? undefined };
  return Object.fromEntries(Object.entries(columns).map(([key, value]) => [key, value && headers.includes(value) ? value : suggested[key as keyof ColumnMapping]]));
}
export async function persistSupplierImport(supplierId: string, fileName: string, rows: ImportRow[], mapping: ColumnMapping,
  money: ImportMoneyOptions, options: SupplierImportOptions): Promise<string> {
  const accepted = acceptedImportRows(rows);
  if (!accepted.length) throw Error("No hay filas válidas para cargar.");
  if (rows.some(r => r.conflictKey && !rows.some(other => other.code === r.code && other.status === "selected"))) throw Error("Resolvé los códigos en conflicto.");
  const db = await getDB(), tx = db.transaction(["suppliers", "priceLists", "priceListItems", "supplierColumnConfig"], "readwrite");
  try {
    const supplier = await tx.objectStore("suppliers").get(supplierId);
    if (!supplier?.active || supplier.deleted_at) throw Error("El proveedor ya no está activo.");
    const id = newId();
    await tx.objectStore("priceLists").put({ id, supplier_id: supplierId, file_name: fileName, row_count: accepted.length,
      status: "mapped", created_at: nowISO(), import_report: importReport(rows),
      column_mapping: { ...mapping, number_format: money.numberFormat, price_mode: options.mode, price_selection: money.preferOffer ? "offer_when_available" : "normal", duplicate_code_selection: options.useAlternateForConflicts ? "alternate_when_unique" : "review" } as Record<string, string> });
    for (const row of accepted) await tx.objectStore("priceListItems").put({ ...row.item!, price_list_id: id });
    const old = (await tx.objectStore("supplierColumnConfig").index("bySupplier").getAll(supplierId))[0];
    const ambiguousCodes = [...new Set([...(old?.code_column === mapping.code && old?.alternate_code_column === mapping.alternateCode ? old?.ambiguous_primary_codes ?? [] : []), ...(options.ambiguousCodes ?? []),
      ...(options.useAlternateForConflicts ? accepted.filter(r => r.item?.code_source === "alternate").map(r => sourceCode(r.original,mapping.code,r.source)).filter(Boolean) : [])])];
    await tx.objectStore("supplierColumnConfig").put({ ...old, id: old?.id ?? newId(), supplier_id: supplierId,
      code_column: mapping.code ?? null, alternate_code_column: mapping.alternateCode ?? null, use_alternate_for_conflicts: options.useAlternateForConflicts === true, ambiguous_primary_codes: ambiguousCodes,
      description_column: mapping.description ?? null, price_column: mapping.price ?? null, offer_price_column: mapping.offerPrice ?? null,
      unit_column: mapping.unit ?? null, currency_column: mapping.currency ?? null, brand_column: mapping.brand ?? null, ean_column: mapping.ean ?? null,
      base_column: mapping.base ?? null, packaging_column: mapping.packaging ?? null, price_mode: options.mode, base_rules: options.baseRules,
      price_number_format: money.numberFormat, prefer_offer: money.preferOffer, discount_column: mapping.discount ?? null, discount_mode: options.discountMode ?? "informative", discount_empty_is_zero: options.emptyDiscountIsZero === true, discount_offers: options.discountOffers === true });
    await tx.done; return id;
  } catch (e) { try { tx.abort(); } catch { /* ya abortada */ } await tx.done.catch(() => undefined); throw e; }
}
