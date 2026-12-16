import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { codePriceConversion, automaticPresentationDecision } from "../automaticQuantities";
import { getDB, priceListsRepo, priceChangesRepo, comparisonSessionsRepo } from "../db";
import { runMatchingForPriceList } from "../runMatching";
import { resolveClearCases } from "../recalculateDictionary";
import { resultStatus } from "../resultFilters";
import { latestUndoAction, undoLastAction } from "../undoHistory";
import type { PriceListItem, Product } from "@/types/database";
const product: Product = { id: "own", supplier_id: "supplier", code: "LVEL125120-9", description: "DISCO C/VELCRO ROJO LUSQTOFF 125MM G120", unit: "", brand: "", currency: "USD", current_price: 1.15, active: true, created_at: "", updated_at: "" };
function source(price = 1.15): PriceListItem {
  return { id: "row", price_list_id: "", supplier_code: product.code, supplier_description: "LIJA VELCRO 6 UNIDADES 125MM 120", supplier_unit: "", supplier_brand: "", supplier_currency: "USD", parsed_price: price, raw_price: String(price), parse_error: null, raw_data: {}, match_state: "safe", matched_product_id: product.id, match_level: "exact_code", match_score: 100, created_at: "", price_basis: { mode: "unit", quantity_source: "unknown", quoted_quantity: 1, original_base: "", original_amount: price, unit_price: price, packaging_quantity: null } };
}
beforeEach(async () => {
  const db = await getDB(); for (const name of db.objectStoreNames) await db.clear(name);
  await db.put("suppliers", { id: "supplier", name: "Proveedor", code: "", email: "", phone: "", active: true, default_currency: "USD", price_includes_vat: false, vat_rate: 21, notes: "", created_at: "", updated_at: "" });
  await db.put("products", product);
});
async function fixture() {
  const db = await getDB();
  const list = await priceListsRepo.create({ supplier_id: "supplier", file_name: "precios.xlsx", row_count: 1, status: "mapped", column_mapping: null });
  await db.put("priceListItems", { ...source(), price_list_id: list.id });
  const id = await runMatchingForPriceList(list.id, "supplier");
  async function current() { return { item: (await db.get("priceListItems", "row"))!, product, change: (await priceChangesRepo.listBySession(id))[0] ?? null }; }
  return { db, list, id, current };
}
describe("mismo código y precio comparable: resolver sin confirmar cantidades del texto", () => {
  it.each([70, 85, 100, 115, 130])("precio %s frente a 100 acepta 1 → 1 dentro del rango", price => {
    expect(codePriceConversion(source(price), { ...product, current_price: 100 })).toMatchObject({ supplier_quantity: 1, own_quantity: 1, source: "automatic_code_price" });
  });
  it.each([69.99, 130.01])("precio %s queda fuera del rango", price => {
    expect(codePriceConversion(source(price), { ...product, current_price: 100 })).toBeNull();
    expect(automaticPresentationDecision(source(price), { ...product, current_price: 100 }).conversion).toBeNull();
  });
  it("no depende del nombre del artículo ni de la cantidad textual", () => {
    for (const [own, incoming] of [["ARTICULO", "ARTICULO X100"], ["ARTICULO X100", "ARTICULO"], ["REPUESTO", "REPUESTO CAJA"], ["DISCO", "DISCO 6 UNIDADES"]]) {
      expect(automaticPresentationDecision({ ...source(), supplier_description: incoming }, { ...product, description: own }).conversion).toMatchObject({ supplier_quantity: 1, own_quantity: 1, source: "automatic_code_price" });
    }
  });
  it("admite un alias ET sólo cuando la identificación ya lo reconoció como prefijo", () => {
    expect(codePriceConversion({ ...source(), supplier_code: "ET-" + product.code, match_level: "code_prefix" }, product)).not.toBeNull();
    expect(codePriceConversion({ ...source(), supplier_code: "ET-" + product.code, match_level: "description" }, product)).toBeNull();
  });
  it("no convierte cercanía de precio en una identidad ni saltea moneda, importe o medidas", () => {
    for (const item of [
      { ...source(), supplier_code: "OTRO" },
      { ...source(), match_state: "review" as const },
      { ...source(), match_level: "description" as const },
      { ...source(), supplier_currency: "ARS" as const },
      { ...source(), parsed_price: null },
      { ...source(), parse_error: "Separadores inválidos" },
      { ...source(), parsed_price: 0 },
    ]) expect(codePriceConversion(item, product)).toBeNull();
    expect(codePriceConversion(source(), { ...product, current_price: 0 })).toBeNull();
    expect(codePriceConversion({ ...source(), supplier_description: 'PARKER 8 X 1 1/4"' }, { ...product, description: 'PARKER 8 X 1/4"' })).toBeNull();
  });
  it("conserva una base de precio explícita y las unidades físicas diferentes", () => {
    const item = source();
    expect(codePriceConversion({ ...item, price_basis: { ...item.price_basis!, quantity_source: "column", quoted_quantity: 6, original_base: "6" } }, product)).toBeNull();
    expect(codePriceConversion({ ...item, price_basis: { ...item.price_basis!, original_base: "BULTO" } }, product)).toBeNull();
    expect(codePriceConversion({ ...item, supplier_unit: "kg" }, product)).toBeNull();
  });
  it("una comparación nueva resuelve el disco sin aprobar ni enseñar cantidades al diccionario", async () => {
    const f = await fixture(); const r = await f.current();
    expect(r.item.matched_presentations?.[0]).toMatchObject({ supplier_quantity: 1, own_quantity: 1, source: "automatic_code_price" });
    expect(r.change).toMatchObject({ new_price: 1.15, diff_absolute: 0, status: "pending" });
    expect(resultStatus(r)).toBe("unchanged");
    expect(await f.db.getAll("equivalences")).toHaveLength(0);
    expect((await comparisonSessionsRepo.get(f.id))!.approved_changes).toBe(0);
  });
  it("el diccionario conserva prioridad incluso si el precio sin convertir coincide", async () => {
    const f = await fixture();
    const memory = { id: "memory", supplier_id: "supplier", supplier_code: product.code, product_id: product.id, supplier_quantity: 400, own_quantity: 100, decision: "confirmed" as const, origin: "manual" as const, confidence: 100, created_at: "", updated_at: "" };
    await f.db.put("equivalences", memory);
    await resolveClearCases(f.id);
    const r = await f.current();
    expect(r.item.matched_presentations?.[0]).toMatchObject({ supplier_quantity: 400, own_quantity: 100, source: "dictionary" });
    expect(r.change!.new_price).toBe(0.29);
    expect(resultStatus(r)).toBe("presentations");
    expect(await f.db.get("equivalences", "memory")).toEqual(memory);
  });
  it("resuelve el pendiente antiguo con el precio de la comparación, es repetible y se puede deshacer", async () => {
    const f = await fixture(); const r = await f.current();
    const old = { ...r.item, matched_presentations: undefined, quantity_review: { own: "El precio proveedor cubre 6 unidad(es); falta confirmar cuántas unidades incluye tu presentación." } };
    await f.db.put("priceListItems", old);
    await f.db.put("products", { ...product, current_price: 10 }); // El precio anterior de esta comparación sigue siendo 1,15.
    expect(await resolveClearCases(f.id)).toMatchObject({ resolved: 1, unchanged: 1, requiresReview: 0 });
    const once = await f.current(); expect(once.change!.old_price).toBe(1.15);
    expect((await resolveClearCases(f.id)).resolved).toBe(0);
    expect(await f.current()).toEqual(once);
    expect(await priceChangesRepo.listBySession(f.id)).toHaveLength(1);
    await undoLastAction((await latestUndoAction())!.id);
    expect((await f.current()).item).toEqual(old);
  });
  it("mantiene intacta una decisión previa", async () => {
    const f = await fixture(); const r = await f.current();
    await f.db.put("priceChanges", { ...r.change!, status: "approved" });
    const before = await f.current();
    await resolveClearCases(f.id);
    expect(await f.current()).toEqual(before);
  });
});
