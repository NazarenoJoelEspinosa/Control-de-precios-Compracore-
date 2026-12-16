import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { presentationQuantity } from "../presentationQuantity";
import { automaticPresentationDecision } from "../automaticQuantities";
import { getDB, priceListsRepo, priceChangesRepo, comparisonSessionsRepo } from "../db";
import { runMatchingForPriceList } from "../runMatching";
import { resolveClearCases } from "../recalculateDictionary";
import { resultStatus } from "../resultFilters";
import { latestUndoAction, undoLastAction } from "../undoHistory";
import type { PriceListItem, Product } from "@/types/database";
const product: Product = { id: "own", supplier_id: "supplier", code: "LQCM245-8", description: "SET HERRAMIENTAS 245PZ LUSQTOFF*", unit: "", brand: "", currency: "USD", current_price: 70, active: true, created_at: "", updated_at: "" };
beforeEach(async () => {
  const db = await getDB(); for (const name of db.objectStoreNames) await db.clear(name);
  await db.put("suppliers", { id: "supplier", name: "Proveedor", code: "", email: "", phone: "", active: true, default_currency: "USD", price_includes_vat: false, vat_rate: 21, notes: "", created_at: "", updated_at: "" });
  await db.put("products", product);
});
async function fixture(price = 70, explicit = false, incoming = "MALETIN CON 245 HERRAMIENTAS") {
  const db = await getDB();
  const list = await priceListsRepo.create({ supplier_id: "supplier", file_name: "juegos.xlsx", row_count: 1, status: "mapped", column_mapping: null });
  const item: PriceListItem = { id: "row", price_list_id: list.id, supplier_code: product.code, supplier_description: incoming, supplier_unit: "", supplier_brand: "", supplier_currency: "USD", parsed_price: price, raw_price: String(price), parse_error: null, raw_data: {}, match_state: "not_found", matched_product_id: null, match_level: null, match_score: null, created_at: "", price_basis: { mode: "unit", quantity_source: explicit ? "unit_price" : "unknown", quoted_quantity: 1, original_base: "", original_amount: price, unit_price: price, packaging_quantity: null } };
  await db.put("priceListItems", item);
  const id = await runMatchingForPriceList(list.id, "supplier");
  async function current() { return { item: (await db.get("priceListItems", item.id))!, product, change: (await priceChangesRepo.listBySession(id))[0] ?? null }; }
  return { db, id, current };
}
describe("juegos completos y su contenido", () => {
  it.each(["SET HERRAMIENTAS 245PZ", "MALETIN CON 245 HERRAMIENTAS", "JUEGO DE 245 PIEZAS", "KIT 245PCS", "ESTUCHE CON 245 PIEZAS"])("%s es un juego de 245 piezas, no 245 unidades vendidas", description => {
    expect(presentationQuantity(description, "")).toMatchObject({ quantity: 1, contents: 245, commercialSet: true });
  });
  it("un juego identificado sigue siendo un juego aunque el contenido no se detalle", async () => {
    const f = await fixture(70, false, "MALETIN DE HERRAMIENTAS"); const r = await f.current();
    expect(r.item.matched_presentations?.[0]).toMatchObject({ supplier_quantity: 1, own_quantity: 1 });
    expect(resultStatus(r)).toBe("unchanged");
    expect(presentationQuantity("KIT CARGADOR Y BATERIA", "")).toMatchObject({ quantity: 1, commercialSet: true });
  });
  it("también interpreta el contenido en la unidad y separa un lote de juegos", () => {
    expect(presentationQuantity("PUNTAS", "Juego de 10")).toMatchObject({ quantity: 1, contents: 10 });
    expect(presentationQuantity("JUEGO 6P X100", "")).toMatchObject({ quantity: 100, contents: 6 });
    expect(presentationQuantity("JUEGO 6P", "", "SKU X100")).toMatchObject({ quantity: 100, contents: 6 });
    expect(presentationQuantity("KIT 12 V 6 PCS", "")).toMatchObject({ quantity: 1, contents: 6 });
    expect(presentationQuantity("TORNILLO X100", "").quantity).toBe(100);
    expect(presentationQuantity("JUEGO 6P 8PCS", "").reason).toContain("contradictorio");
  });
  it.each([false, true])("LQCM245-8 con base unitaria explícita=%s usa 1 → 1 y USD 70", async explicit => {
    const f = await fixture(70, explicit); const r = await f.current();
    expect(r.item.matched_presentations?.[0]).toMatchObject({ supplier_quantity: 1, own_quantity: 1 });
    expect(r.change).toMatchObject({ new_price: 70, diff_absolute: 0, status: "pending" });
    expect(resultStatus(r)).toBe("unchanged");
    expect((await comparisonSessionsRepo.get(f.id))!.approved_changes).toBe(0);
  });
  it("resuelve pendientes antiguos sin duplicar y permite deshacer", async () => {
    const f = await fixture(); const r = await f.current();
    const old = { ...r.item, matched_presentations: undefined, quantity_review: { own: "Falta confirmar cuántas unidades cubre el precio del proveedor; tu presentación es x245." } };
    await f.db.put("priceListItems", old);
    expect(await resolveClearCases(f.id)).toMatchObject({ resolved: 1, unchanged: 1, requiresReview: 0 });
    const once = await f.current();
    expect((await resolveClearCases(f.id)).resolved).toBe(0);
    expect(await f.current()).toEqual(once);
    expect(await priceChangesRepo.listBySession(f.id)).toHaveLength(1);
    await undoLastAction((await latestUndoAction())!.id);
    expect((await f.current()).item).toEqual(old);
  });
  it("no cambia cantidades confirmadas en el diccionario", async () => {
    const f = await fixture();
    const memory = { id: "memory", supplier_id: "supplier", supplier_code: product.code, product_id: product.id, supplier_quantity: 245, own_quantity: 245, decision: "confirmed" as const, origin: "manual" as const, confidence: 100, created_at: "", updated_at: "" };
    await f.db.put("equivalences", memory);
    await resolveClearCases(f.id);
    expect((await f.current()).item.matched_presentations?.[0]).toMatchObject({ supplier_quantity: 245, own_quantity: 245, source: "dictionary" });
    expect(resultStatus(await f.current())).toBe("unchanged");
    expect(await f.db.get("equivalences", memory.id)).toEqual(memory);
  });
  it("si el contenido difiere o un lado vende piezas sueltas, exige una decisión", async () => {
    const f = await fixture(70, false, "MALETIN CON 200 HERRAMIENTAS");
    expect(resultStatus(await f.current())).toBe("presentations");
    expect((await f.current()).item.quantity_review?.own).toContain("Contenido distinto");
    const r = await f.current();
    expect(automaticPresentationDecision({ ...r.item, parsed_price: 140, supplier_description: "HERRAMIENTA POR UNIDAD" }, product).reason).toContain("juego completo o a piezas sueltas");
  });
  it("conserva la revisión de precios después de convertir", async () => {
    const f = await fixture(100); const r = await f.current();
    expect(r.change!.new_price).toBe(100);
    expect(resultStatus(r)).toBe("presentations");
  });
  it("respeta una base explícita de varios juegos sin multiplicar por las piezas interiores", async () => {
    const f = await fixture(); const r = await f.current();
    const item = { ...r.item, price_basis: { ...r.item.price_basis!, quantity_source: "column" as const, quoted_quantity: 10, original_base: "10" } };
    expect(automaticPresentationDecision(item, product).conversion).toMatchObject({ supplier_quantity: 10, own_quantity: 1 });
  });
  it("un juego no oculta una base de precio desconocida", async () => {
    const f = await fixture(); const r = await f.current();
    expect(automaticPresentationDecision({ ...r.item, price_basis: { ...r.item.price_basis!, quantity_source: "unknown", original_base: "BULTO" } }, product).reason).toContain("cuántos juegos cubre el precio");
  });
  it("una identidad ambigua sigue pendiente aunque ambos juegos y precios coincidan", async () => {
    const f = await fixture(); const r = await f.current();
    expect(automaticPresentationDecision({ ...r.item, match_state: "review" }, product).conversion).toBeNull();
  });
});
