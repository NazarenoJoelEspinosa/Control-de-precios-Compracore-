import { discountedAmount } from "./discounts";
import { importCurrency, importPrice, inspectImportMoney, type ImportMoneyOptions } from "./importMoney";
import { catalogDiscount, type CatalogColumnMapping } from "./catalogDiscount";
import type { Currency, Product, SourceRow, DiscountMode } from "@/types/database";

export interface CatalogMoneyOptions extends ImportMoneyOptions { discountMode?: DiscountMode; emptyDiscountIsZero?: boolean }
export function prepareCatalogImport(rows: Record<string, unknown>[], mapping: CatalogColumnMapping, fallback: Currency, options?: CatalogMoneyOptions, sources?: SourceRow[]) {
  const products: Omit<Product, "id" | "created_at" | "updated_at" | "supplier_id">[] = [];
  const errors: string[] = [];
  let skipped = 0;
  if (!mapping.code || !mapping.description || !mapping.price) return { products, errors, skipped };
  if (options && inspectImportMoney(rows, mapping, options).needsFormat) errors.push("Elegí los separadores de esta lista: hay importes ambiguos.");
  if (options?.discountMode === "before_discount" && !mapping.discount) return { products, errors: [...errors, "Elegí la columna Descuento para calcular el precio neto de OneSoft."], skipped };
  rows.forEach((row, index) => {
    const code = String(row[mapping.code!] ?? "").trim();
    if (!code) { skipped++; return; }
    try {
      const money = importCurrency(row[mapping.price!], row[mapping.currency ?? ""], fallback, options);
      if (!money.currency || money.error) throw new Error(money.error ?? "Moneda inválida");
      const discount = catalogDiscount(row, mapping.discount, sources?.[index]);
      const original = importPrice(row[mapping.price!], options);
      const net = Math.round(discountedAmount(original, discount, options?.discountMode, options?.emptyDiscountIsZero) * 100) / 100;
      products.push({ code, description: String(row[mapping.description!] ?? "").trim(),
        brand: String(row[mapping.brand ?? ""] ?? "").trim(), unit: String(row[mapping.unit ?? ""] ?? "").trim(),
        discount, discount_mode: options?.discountMode ?? "informative", price_before_discount: options?.discountMode === "before_discount" ? original : undefined, currency: money.currency, current_price: net, active: true });
    } catch (e) { errors.push(`Fila ${index + 1}, ${code}: ${e instanceof Error ? e.message : "Precio inválido"}`); }
  });
  return { products, errors, skipped };
}

