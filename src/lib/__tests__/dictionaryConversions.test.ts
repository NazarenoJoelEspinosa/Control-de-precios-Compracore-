import "fake-indexeddb/auto";
import { IDBObjectStore } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDB, priceListsRepo, priceChangesRepo, comparisonSessionsRepo } from "../db";
import { buildSupplierPreview } from "../supplierImport";
import { dictionaryConversions, explicitPriceBase } from "../dictionaryConversions";
import { runMatchingForPriceList } from "../runMatching";
import { recalculateDictionary } from "../recalculateDictionary";
import { resultStatus } from "../resultFilters";
import { decidePriceChanges, confirmMatch } from "../reviewActions";
import { savePresentations } from "../savePresentations";
import { latestUndoAction, undoLastAction } from "../undoHistory";
import type { Equivalence, PriceListItem, Product } from "@/types/database";

const product: Product = { id: "own100", supplier_id: "s", code: "EMXS4511X100", description: "ARTICULO EMTOP X100", unit: "x100", brand: "", currency: "ARS", current_price: 950, active: true, created_at: "", updated_at: "" };
const memory: Equivalence = { id: "memory", supplier_id: "s", supplier_code: "EMXS4511", product_id: product.id, decision: "confirmed", supplier_quantity: 400, own_quantity: 100, origin: "manual", confidence: 100, created_at: "", updated_at: "" };
const item: PriceListItem = { id: "row", price_list_id: "list", supplier_code: "ET-EMXS4511", supplier_description: "ARTICULO EMTOP", supplier_unit: "", supplier_brand: "", supplier_currency: "ARS", raw_price: "4000", parsed_price: 4000, parse_error: null, match_state: "not_found", matched_product_id: null, match_level: null, match_score: null, raw_data: {}, created_at: "", price_basis: { mode: "unit", quoted_quantity: 1, original_base: "", original_amount: 4000, unit_price: 4000, packaging_quantity: null } };
beforeEach(async () => {
  const db = await getDB(); for (const name of db.objectStoreNames) await db.clear(name);
  await db.put("suppliers", { id: "s", name: "ET", code: "ET", email: "", phone: "", active: true, ignore_et_prefix: true, default_currency: "ARS", price_includes_vat: false, vat_rate: 21, notes: "", created_at: "", updated_at: "" });
  await db.put("products", product); await db.put("equivalences", memory);
});
async function fixture(source: PriceListItem = item) {
  const db = await getDB();
  const list = await priceListsRepo.create({ supplier_id: "s", file_name: "ET.xlsx", row_count: 1, status: "mapped", column_mapping: null });
  await db.put("priceListItems", { ...source, price_list_id: list.id });
  const sessionId = await runMatchingForPriceList(list.id, "s");
  return { db, sessionId, listId: list.id, session: (await comparisonSessionsRepo.get(sessionId))! };
}
async function result(sessionId: string) {
  const db = await getDB();
  return { item: (await db.get("priceListItems", item.id))!, product, change: (await priceChangesRepo.listBySession(sessionId))[0] ?? null };
}
describe("ET-EMXS4511 → EMXS4511X100: prioridad y límites", () => {
  it("importa una base desconocida sin perder la fila y la resuelve con el diccionario", async () => {
    const preview = buildSupplierPreview({ headers: ["Código", "Descripción", "Precio", "Base"], rows: [{ Código: item.supplier_code, Descripción: item.supplier_description, Precio: 4000, Base: "BULTO" }], headerRowIndex: 0 },
      { code: "Código", description: "Descripción", price: "Precio", base: "Base" },
      { numberFormat: "dot_decimal", currencyChoices: {}, askCurrency: false }, { mode: "quoted", baseRules: {} }, "ARS");
    expect(preview[0].item?.price_basis?.quantity_source).toBe("unknown");
    const unit = buildSupplierPreview({ headers: ["Código", "Descripción", "Unitario", "Base"], rows: [{ Código: item.supplier_code, Descripción: item.supplier_description, Unitario: 10, Base: "" }], headerRowIndex: 0 },
      { code: "Código", description: "Descripción", price: "Unitario", base: "Base" },
      { numberFormat: "dot_decimal", currencyChoices: {}, askCurrency: false }, { mode: "unit", baseRules: {} }, "ARS")[0].item!;
    expect(explicitPriceBase(unit)).toBe(1);
    expect(dictionaryConversions(unit, [memory], new Set([product.id]), true)[0].basis_conflict).toEqual({ imported: 1, learned: 400 });
    const f = await fixture({ ...preview[0].item!, id: item.id });
    expect((await result(f.sessionId)).change!.new_price).toBe(1000);
    expect(resultStatus(await result(f.sessionId))).toBe("pending");
  });
  it("un 1 de respaldo antiguo no pisa 400 y el aumento se calcula después de convertir", async () => {
    const f = await fixture(); const row = await result(f.sessionId);
    expect(row.item.matched_presentations).toEqual([{ product_id: product.id, supplier_quantity: 400, own_quantity: 100, source: "dictionary" }]);
    expect(row.change).toMatchObject({ new_price: 1000, diff_percent: 5.26, status: "pending" });
    expect(resultStatus(row)).toBe("pending");
    expect(await f.db.get("equivalences", memory.id)).toEqual(memory);
    await decidePriceChanges([row.change!.id], "approved");
  });
  it("la base explícita 1 frente a 400 queda en cantidades y bloquea aprobar hasta elegir", async () => {
    const f = await fixture({ ...item, price_basis: { ...item.price_basis!, original_base: "Unidades", quantity_source: "column" } });
    const row = await result(f.sessionId);
    expect(row.item.matched_presentations?.[0].basis_conflict).toEqual({ imported: 1, learned: 400 });
    expect(resultStatus(row)).toBe("presentations");
    await expect(decidePriceChanges([row.change!.id], "approved")).rejects.toThrow(/presentación/i);
    await savePresentations(f.session, row.item, [{ product_id: product.id, supplier_quantity: 400, own_quantity: 100 }]);
    const resolved = await result(f.sessionId);
    expect(resolved.change!.new_price).toBe(1000); expect(resultStatus(resolved)).toBe("pending");
    expect(resolved.item.matched_presentations?.[0].basis_conflict).toBeUndefined();
    await recalculateDictionary(f.sessionId);
    expect(resultStatus(await result(f.sessionId))).toBe("pending");
    await decidePriceChanges([resolved.change!.id], "approved");
  });
  it("respeta una columna unitaria explícita y evita dividir dos veces, pero avisa el conflicto", async () => {
    const f = await fixture({ ...item, parsed_price: 10, raw_price: "10", source_price_column: "Precio unitario", price_basis: { ...item.price_basis!, original_amount: 10, unit_price: 10, quantity_source: "unit_price" } });
    const row = await result(f.sessionId);
    expect(row.change!.new_price).toBe(1000); expect(resultStatus(row)).toBe("presentations");
  });
  it("aplica el criterio del 30% al precio convertido y conserva los límites de comparaciones antiguas", async () => {
    const f = await fixture({ ...item, raw_price: "20000", price_basis: { ...item.price_basis!, original_amount: 20000 } });
    expect((await result(f.sessionId)).change!.new_price).toBe(5000);
    expect(resultStatus(await result(f.sessionId))).toBe("presentations");
    const supplier = (await f.db.get("suppliers", "s"))!;
    await f.db.put("suppliers", { ...supplier, presentation_increase_percent: 5, presentation_decrease_percent: 20 });
    const g = await fixture(); const current = await result(g.sessionId);
    expect(resultStatus(current)).toBe("pending"); // +5,26%: la nueva regla es 30%.
    expect(resultStatus({ ...current, item: { ...current.item, review_policy: undefined } })).toBe("presentations"); // El snapshot antiguo conserva +5%.
    const h = await fixture({ ...item, price_basis: { ...item.price_basis!, original_amount: 2000 } });
    expect((await result(h.sessionId)).change!.new_price).toBe(500);
    expect(resultStatus(await result(h.sessionId))).toBe("presentations");
  });
  it("reconoce bases antiguas, aísla presentaciones y sólo acepta ET con la opción habilitada", () => {
    expect(explicitPriceBase(item)).toBeNull();
    expect(explicitPriceBase({ ...item, price_basis: { ...item.price_basis!, original_base: "DESCONOCIDA" } })).toBeNull();
    expect(explicitPriceBase({ ...item, price_basis: { ...item.price_basis!, quoted_quantity: 400, original_base: "UN.00400" } })).toBe(400);
    expect(dictionaryConversions(item, [memory], new Set([product.id]))).toEqual([]);
    expect(dictionaryConversions(item, [memory], new Set([product.id]), true)[0].supplier_quantity).toBe(400);
    expect(dictionaryConversions(item, [memory], new Set(), true)).toEqual([]);
    expect(dictionaryConversions({ ...item, price_basis: undefined }, [memory], new Set([product.id]), true)[0].supplier_quantity).toBe(400);
    expect(() => dictionaryConversions(item, [memory, { ...memory, id: "duplicate", supplier_code: item.supplier_code, supplier_quantity: 1 }], new Set([product.id]), true)).toThrow("contradictorias");
  });
  it("confirmar identidad con un 1 de respaldo tampoco destruye la cantidad aprendida", async () => {
    const f = await fixture();
    await confirmMatch(f.session, (await result(f.sessionId)).item, product.id);
    expect((await result(f.sessionId)).change!.new_price).toBe(1000);
    expect((await f.db.getAll("equivalences"))[0].supplier_quantity).toBe(400);
  });
});
describe("recálculo de la comparación activa", () => {
  async function poisoned() {
    const f = await fixture(); const row = await result(f.sessionId);
    await f.db.put("priceListItems", { ...row.item, matched_presentations: [{ product_id: product.id, supplier_quantity: 1, own_quantity: 100 }] });
    await f.db.put("priceChanges", { ...row.change!, new_price: 400000, diff_absolute: 399050, diff_percent: 42005.26 });
    return f;
  }
  it("repara pendientes, es idempotente, conserva el diccionario y permite deshacer", async () => {
    const f = await poisoned(); const before = await result(f.sessionId);
    expect(await recalculateDictionary(f.sessionId)).toBe(1);
    expect((await result(f.sessionId)).change!.new_price).toBe(1000);
    const once = await result(f.sessionId);
    await recalculateDictionary(f.sessionId); expect(await result(f.sessionId)).toEqual(once);
    await undoLastAction((await latestUndoAction())!.id); expect(await result(f.sessionId)).toEqual(before);
    expect(await f.db.get("equivalences", memory.id)).toEqual(memory);
  });
  it.each(["approved", "rejected", "edited"] as const)("conserva decisiones %s intactas", async status => {
    const f = await poisoned(); const row = await result(f.sessionId);
    await f.db.put("priceChanges", { ...row.change!, status });
    const before = await result(f.sessionId);
    expect(await recalculateDictionary(f.sessionId)).toBe(0);
    expect(await result(f.sessionId)).toEqual(before);
  });
  it("marca contradicciones y no cambia la comparación si falla el guardado", async () => {
    const f = await poisoned(); const row = await result(f.sessionId);
    await f.db.put("priceListItems", { ...row.item, price_basis: { ...item.price_basis!, original_base: "Unidades" } });
    const before = await result(f.sessionId);
    const originalPut = IDBObjectStore.prototype.put;
    const fail = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore["put"]>) {
      if (this.name === "comparisonSessions") throw Error("fallo simulado");
      return originalPut.apply(this, args);
    });
    try { await expect(recalculateDictionary(f.sessionId)).rejects.toThrow("fallo simulado"); } finally { fail.mockRestore(); }
    expect(await result(f.sessionId)).toEqual(before);
    await recalculateDictionary(f.sessionId);
    expect(resultStatus(await result(f.sessionId))).toBe("presentations");
    await f.db.put("comparisonSessions", { ...f.session, status: "closed" });
    await expect(recalculateDictionary(f.sessionId)).rejects.toThrow("abierta");
  });
});
