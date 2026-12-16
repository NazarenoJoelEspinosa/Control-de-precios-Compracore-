import "fake-indexeddb/auto";
import { IDBObjectStore } from "fake-indexeddb";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SettingsPage from "@/features/settings/SettingsPage";
import ResultsPage from "../ResultsPage";
import { automaticUnitConversion, missingQuantityReason } from "@/lib/automaticQuantities";
import { getDB, priceListsRepo, priceChangesRepo, comparisonSessionsRepo, settingsRepo } from "@/lib/db";
import { resolveClearCases } from "@/lib/recalculateDictionary";
import { runMatchingForPriceList } from "@/lib/runMatching";
import { resultStatus } from "@/lib/resultFilters";
import { presentationReviewReason } from "@/lib/presentationReview";
import { savePresentations } from "@/lib/savePresentations";
import { decidePriceChanges } from "@/lib/reviewActions";
import { latestUndoAction, undoLastAction } from "@/lib/undoHistory";
import type { PriceListItem, Product } from "@/types/database";
const riveter: Product = { id: "riveter", supplier_id: "pronor", code: "EHRR101", description: "REMACHADORA EMTOP EHRR101*", unit: "", brand: "", currency: "ARS", current_price: 7000, active: true, created_at: "", updated_at: "" };
const own100: Product = { ...riveter, id: "screw100", code: "EMXS4511X100", description: "AUTOPERF. HEX T2 14X3/4 EMTOP X100", current_price: 5000 };
const row = (id: string, code: string, description: string, price: number): PriceListItem => ({ id, price_list_id: "", supplier_code: code, supplier_description: description, supplier_unit: "", supplier_brand: "", supplier_currency: "ARS", raw_price: String(price), parsed_price: price, parse_error: null, raw_data: {}, match_state: "safe", match_level: "code_prefix", match_score: 100, matched_product_id: id === "r" ? riveter.id : own100.id, created_at: "", price_basis: { mode: "unit", quoted_quantity: 1, quantity_source: "unknown", original_base: "", original_amount: price, unit_price: price, packaging_quantity: null } });
const riveterRow = row("r", "ET-EHRR101", "Remachadora pop 10.5 pul 2.4-4.8mm Emtop EHRR101", 7000);
const screwRow = row("s", "ET-EMXS4511", "Tornillo autoperf cab hex mecha ar caucho 14x3/4 6,3x19mm x 400u EMTOP EMXS4511", 16000);
let renderer: ReactTestRenderer | undefined;
beforeEach(async () => {
  const db = await getDB(); for (const name of db.objectStoreNames) await db.clear(name);
  await db.put("suppliers", { id: "pronor", name: "Pronor", code: "PR", email: "", phone: "", active: true, ignore_et_prefix: true, default_currency: "ARS", price_includes_vat: false, vat_rate: 21, notes: "", created_at: "", updated_at: "" });
  for (const p of [riveter, own100]) await db.put("products", p);
  await db.put("equivalences", { id: "memory", supplier_id: "pronor", supplier_code: "EMXS4511", product_id: own100.id, supplier_quantity: 400, own_quantity: 100, decision: "confirmed", origin: "manual", confidence: 100, created_at: "", updated_at: "" });
});
afterEach(() => { if (renderer) act(() => renderer!.unmount()); renderer = undefined; vi.unstubAllGlobals(); });
async function fixture(rows = [riveterRow, screwRow], old = false) {
  const db = await getDB();
  const list = await priceListsRepo.create({ supplier_id: "pronor", file_name: "Pronor.xlsx", row_count: rows.length, status: "mapped", column_mapping: null });
  for (const r of rows) await db.put("priceListItems", { ...r, price_list_id: list.id });
  const id = await runMatchingForPriceList(list.id, "pronor");
  if (old) {
    const imported = (await db.get("priceListItems", "r"))!;
    await db.put("priceListItems", { ...imported, matched_presentations: undefined, quantity_review: undefined });
  }
  return { db, id, session: (await comparisonSessionsRepo.get(id))! };
}
async function result(id: string, itemId: string, product: Product) {
  const db = await getDB(); const change = (await priceChangesRepo.listBySession(id)).find(c => c.price_list_item_id === itemId) ?? null;
  return { item: (await db.get("priceListItems", itemId))!, product, change };
}
describe("Pronor: resolver cantidades claras", () => {
  it("en nuevas comparaciones aplica 400 → 100 y 1 → 1 sin aprobar precios", async () => {
    const f = await fixture();
    const screw = await result(f.id, "s", own100), tool = await result(f.id, "r", riveter);
    expect(screw.item.matched_presentations?.[0]).toMatchObject({ supplier_quantity: 400, own_quantity: 100, source: "dictionary" });
    expect(screw.change).toMatchObject({ new_price: 4000, status: "pending" });
    expect(resultStatus(screw)).toBe("pending");
    expect(tool.item.matched_presentations?.[0]).toMatchObject({ supplier_quantity: 1, own_quantity: 1, source: "automatic_unit" });
    expect(tool.change).toMatchObject({ new_price: 7000, status: "pending" });
    expect(resultStatus(tool)).toBe("unchanged");
    expect((await comparisonSessionsRepo.get(f.id))?.approved_changes).toBe(0);
  });
  it("un precio unitario con variación normal queda listo y espera la aprobación manual", async () => {
    const source = { ...riveterRow, raw_price: "8000", parsed_price: 8000, price_basis: { ...riveterRow.price_basis!, original_amount: 8000 } };
    const f = await fixture([source]);
    const tool = await result(f.id, "r", riveter);
    expect(resultStatus(tool)).toBe("pending");
    expect(tool.change).toMatchObject({ new_price: 8000, status: "pending" });
    expect((await comparisonSessionsRepo.get(f.id))?.approved_changes).toBe(0);
    await decidePriceChanges([tool.change!.id], "approved");
    expect((await comparisonSessionsRepo.get(f.id))?.approved_changes).toBe(1);
  });
  it("el lote informa resueltos y revisión y no duplica resultados", async () => {
    const f = await fixture(undefined, true);
    const memory = await f.db.getAll("equivalences");
    expect(await resolveClearCases(f.id)).toMatchObject({ resolved: 1, requiresReview: 0, ready: 1, unchanged: 1 });
    const once = await f.db.getAll("priceChanges");
    expect(await resolveClearCases(f.id)).toMatchObject({ resolved: 0, requiresReview: 0, ready: 1, unchanged: 1 });
    expect(await f.db.getAll("priceChanges")).toEqual(once);
    expect(await f.db.getAll("equivalences")).toEqual(memory);
    expect((await f.db.getAll("priceChanges")).every(c => c.status === "pending")).toBe(true);
  });
  it("no inventa la base de un embalaje indefinido y permite confirmarla manualmente", async () => {
    const p = { ...riveter, id: "unknown", code: "TOR", description: "TORNILLO ZINCADO", unit: "" };
    const db = await getDB(); await db.put("products", p);
    const source = { ...row("u", "TOR", "TORNILLO ZINCADO CAJA", 100), matched_product_id: p.id };
    const f = await fixture([source]);
    const current = await result(f.id, "u", p);
    expect(resultStatus(current)).toBe("presentations");
    expect(presentationReviewReason(current.item, p, current.change)).toContain("precio y cuántas incluye tu presentación");
    expect(await resolveClearCases(f.id)).toMatchObject({ resolved: 0, requiresReview: 1, ready: 0 });
    if (current.change) await expect(decidePriceChanges([current.change.id], "approved")).rejects.toThrow("presentación");
    await savePresentations(f.session, current.item, [{ product_id: p.id, supplier_quantity: 100, own_quantity: 1 }]);
    expect(resultStatus(await result(f.id, "u", p))).toBe("pending");
  });
  it("explica base explícita incompatible y variación grande después de convertir", async () => {
    const f = await fixture([{ ...screwRow, price_basis: { ...screwRow.price_basis!, quantity_source: "column", original_base: "Unidades" } }, { ...riveterRow, price_basis: { ...riveterRow.price_basis!, original_amount: 100000 } }]);
    const summary = await resolveClearCases(f.id);
    expect(summary).toMatchObject({ resolved: 0, requiresReview: 2, ready: 0 });
    const screw = await result(f.id, "s", own100), tool = await result(f.id, "r", riveter);
    expect(presentationReviewReason(screw.item, own100, screw.change)).toContain("Base del Excel: 1 unidades; base del diccionario: 400");
    expect(presentationReviewReason(tool.item, riveter, tool.change)).toContain("después de convertir");
    await expect(decidePriceChanges([tool.change!.id], "approved")).rejects.toThrow("presentación");
  });
  it.each(["approved", "rejected", "edited"] as const)("conserva resultados %s mientras resuelve otro pendiente", async status => {
    const f = await fixture(undefined, true);
    const screw = await result(f.id, "s", own100);
    await f.db.put("priceChanges", { ...screw.change!, status });
    const before = await result(f.id, "s", own100);
    expect((await resolveClearCases(f.id)).resolved).toBe(1);
    expect(await result(f.id, "s", own100)).toEqual(before);
  });
  it("un código alternativo no roba un vínculo activo ni esconde el conflicto", async () => {
    const duplicate = { ...screwRow, id: "duplicate", supplier_code: "EMXS4511" };
    const f = await fixture([screwRow, duplicate]);
    const imported = (await f.db.get("priceListItems", "duplicate"))!;
    await f.db.put("priceListItems", { ...imported, match_state: "not_found", matched_product_id: null, matched_presentations: undefined });
    expect((await resolveClearCases(f.id)).requiresReview).toBe(1);
    const conflict = (await f.db.get("priceListItems", "duplicate"))!;
    expect(conflict.match_state).toBe("review"); expect(conflict.review_reason).toContain("otro vínculo activo");
    expect(conflict.matched_presentations).toBeUndefined();
    expect((await f.db.get("priceListItems", "s"))!.matched_presentations?.[0].product_id).toBe(own100.id);
  });
  it("se puede deshacer y un fallo de escritura revierte toda la operación", async () => {
    const f = await fixture(undefined, true);
    const before = await f.db.getAll("priceListItems");
    await resolveClearCases(f.id); await undoLastAction((await latestUndoAction())!.id);
    expect(await f.db.getAll("priceListItems")).toEqual(before);
    const put = IDBObjectStore.prototype.put;
    const spy = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function(this: IDBObjectStore, ...args: Parameters<IDBObjectStore["put"]>) { if (this.name === "comparisonSessions") throw Error("fallo simulado"); return put.apply(this, args); });
    try { await expect(resolveClearCases(f.id)).rejects.toThrow("fallo simulado"); } finally { spy.mockRestore(); }
    expect(await f.db.getAll("priceListItems")).toEqual(before);
  });
  it("el botón de la comparación activa resuelve y muestra el resumen sin aprobar", async () => {
    const f = await fixture(undefined, true);
    vi.stubGlobal("window", { addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn() });
    await act(async () => { renderer = create(<MemoryRouter initialEntries={[`/comparisons/${f.id}`]}><Routes><Route path="/comparisons/:sessionId" element={<ResultsPage/>}/></Routes></MemoryRouter>); });
    const button = renderer!.root.findAllByType("button").find(b => b.children.join("") === "Resolver casos claros")!;
    expect(button).toBeDefined();
    await act(async () => { await button.props.onClick(); });
    expect(JSON.stringify(renderer!.toJSON())).toContain("1 caso resuelto · 0 por revisar · 1 listo para aprobar · 1 sin cambios");
    expect((await priceChangesRepo.listBySession(f.id)).every(c => c.status === "pending")).toBe(true);
  });
  it("la configuración comunica aprobación manual y ya no ofrece aprobar automáticamente", async () => {
    await settingsRepo.save({ auto_confirm_exact: true });
    await act(async () => { renderer = create(<SettingsPage/>); });
    const text = JSON.stringify(renderer!.toJSON());
    expect(text).toContain("la aprobación siempre la hacés vos");
    expect(text).not.toContain("Aprobar precios de códigos coincidentes");
    const save = renderer!.root.findAllByType("button").find(b => b.children.join("") === "Guardar configuración")!;
    await act(async () => { await save.props.onClick(); });
    expect((await settingsRepo.get()).auto_confirm_exact).toBe(false);
  });
  it("distingue cuál de las dos cantidades falta confirmar", () => {
    const generic = { ...riveter, description: "ARTICULO", unit: "" };
    const knownBase = { ...riveterRow, supplier_description: "ARTICULO", price_basis: { ...riveterRow.price_basis!, quantity_source: "column" as const, original_base: "UN.01000", quoted_quantity: 1000 } };
    expect(missingQuantityReason(knownBase, generic)).toBe("El precio proveedor cubre 1000 unidad(es); falta confirmar cuántas unidades incluye tu presentación.");
    expect(missingQuantityReason({ ...riveterRow, parsed_price: 14001, supplier_description: "ARTICULO" }, { ...generic, unit: "x100" })).toBe("Falta confirmar cuántas unidades cubre el precio del proveedor; tu presentación es x100.");
  });
  it("mantiene la revisión de cantidades cuando el precio del mismo código supera el rango aceptado", () => {
    expect(automaticUnitConversion(riveterRow, riveter)?.supplier_quantity).toBe(1);
    for (const description of ["Remachadora kit 2 piezas", "Remachadora x100", "Remachadora x 100u EMTOP", "Remachadora caja", "Remachadora por par"]) expect(automaticUnitConversion({ ...riveterRow, parsed_price: 14001, supplier_description: description }, riveter)).toBeNull();
    expect(automaticUnitConversion({ ...riveterRow, supplier_description: "Repuesto para remachadora" }, riveter)).toMatchObject({ supplier_quantity: 1, own_quantity: 1 });
    expect(automaticUnitConversion({ ...riveterRow, supplier_unit: "kg" }, riveter)).toBeNull();
    expect(automaticUnitConversion({ ...riveterRow, match_state: "review" }, riveter)).toBeNull();
    expect(automaticUnitConversion({ ...riveterRow, supplier_description: "ARANDELA", supplier_unit: "U" }, { ...riveter, description: "ARANDELA", unit: "U" })).toMatchObject({ supplier_quantity: 1, own_quantity: 1 });
  });
});
