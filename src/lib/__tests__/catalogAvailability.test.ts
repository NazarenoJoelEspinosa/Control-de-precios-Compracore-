import "fake-indexeddb/auto";
import { IDBObjectStore } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDB, priceListsRepo, comparisonSessionsRepo, priceChangesRepo } from "../db";
import { setCatalogDiscontinued } from "../catalogAvailability";
import { runMatchingForPriceList } from "../runMatching";
import { resolveClearCases } from "../recalculateDictionary";
import { savePieceLinks } from "../pieceLinks";
import { latestUndoAction, undoLastAction } from "../undoHistory";
import { exportBackup, importBackup } from "../backup";
import { closeComparison } from "../comparisonLifecycle";
import { catalogRevision, syncCatalog } from "../catalogSync";
import type { Product, PriceListItem, Equivalence } from "@/types/database";
const p: Product = { id: "own", supplier_id: "supplier", code: "OWN", description: "ARTICULO XU", unit: "U", brand: "", currency: "ARS", current_price: 10, active: true, created_at: "", updated_at: "" };
const other: Product = { ...p, id: "other", code: "OWN100", description: "ARTICULO X100", unit: "x100", current_price: 1000 };
beforeEach(async () => {
  const db = await getDB(); for (const name of db.objectStoreNames) await db.clear(name);
  for (const id of ["supplier", "foreign"]) await db.put("suppliers", { id, name: id, code: "", email: "", phone: "", active: true, default_currency: "ARS", price_includes_vat: false, vat_rate: 21, notes: "", created_at: "", updated_at: "" });
  for (const product of [p, other, { ...p, id: "foreign-own", supplier_id: "foreign" }]) await db.put("products", product);
});
async function newList() {
  const db = await getDB();
  const list = await priceListsRepo.create({ supplier_id: "supplier", file_name: "precios.csv", row_count: 1, status: "mapped", column_mapping: null });
  const row: PriceListItem = { id: crypto.randomUUID(), price_list_id: list.id, supplier_code: "SUP", supplier_description: "ARTICULO", supplier_unit: "", supplier_brand: "", supplier_currency: "ARS", raw_price: "12", parsed_price: 12, parse_error: null, raw_data: {}, matched_product_id: null, match_state: "not_found", match_level: "none", match_score: null, created_at: "", price_basis: { mode: "unit", quoted_quantity: 1, quantity_source: "unknown", original_base: "", original_amount: 12, unit_price: 12, packaging_quantity: null } };
  await db.put("priceListItems", row);
  const id = await runMatchingForPriceList(list.id, "supplier");
  return { db, list, row, id, session: (await comparisonSessionsRepo.get(id))! };
}
async function fixture() {
  const db = await getDB();
  for (const product of [p, other]) await db.put("equivalences", { id: "memory-" + product.id, supplier_id: "supplier", supplier_code: "SUP", product_id: product.id, supplier_quantity: 1, own_quantity: product.id === "own" ? 1 : 100, decision: "confirmed", origin: "manual", confidence: 100, created_at: "", updated_at: "" } satisfies Equivalence);
  const f = await newList();
  const prices = await priceChangesRepo.listBySession(f.id);
  const approved = prices.find(c => c.product_id === other.id)!;
  await db.put("priceChanges", { ...approved, status: "approved" });
  return f;
}
describe("discontinuar mi artículo para este proveedor", () => {
  it("aparta sólo mi presentación, conserva la otra aprobación y el diccionario, y se puede deshacer", async () => {
    const f = await fixture(); const before = await f.db.getAll("priceListItems"), prices = await priceChangesRepo.listBySession(f.id), memory = await f.db.getAll("equivalences");
    await setCatalogDiscontinued(f.session, [p.id], true);
    expect(await f.db.get("products", p.id)).toMatchObject({ active: true, supplier_discontinued: true });
    expect((await f.db.get("products", "foreign-own"))!.supplier_discontinued).toBeUndefined();
    const row = (await f.db.get("priceListItems", f.row.id))!;
    expect(row.matched_presentations?.map(c => c.product_id)).toEqual([other.id]);
    expect(await priceChangesRepo.listBySession(f.id)).toEqual(prices.filter(c => c.product_id === other.id));
    expect(await f.db.getAll("equivalences")).toEqual(memory);
    expect(await f.db.getAll("discontinuedCodes")).toHaveLength(0);
    await undoLastAction((await latestUndoAction())!.id);
    expect(await f.db.get("products", p.id)).toEqual(p);
    expect(await f.db.getAll("priceListItems")).toEqual(before);
    expect(await priceChangesRepo.listBySession(f.id)).toEqual(prices);
  });
  it("se recuerda en listas nuevas y Resolver casos claros no lo vuelve a vincular", async () => {
    const f = await fixture(); await setCatalogDiscontinued(f.session, [p.id], true);
    const next = await newList(); await resolveClearCases(next.id);
    const row = (await next.db.get("priceListItems", next.row.id))!;
    expect(row.matched_presentations?.some(c => c.product_id === p.id)).not.toBe(true);
    expect((await priceChangesRepo.listBySession(next.id)).some(c => c.product_id === p.id)).toBe(false);
    await expect(savePieceLinks(next.session, [{ itemId: row.id, conversions: [{ product_id: p.id, supplier_quantity: 1, own_quantity: 1 }] }])).rejects.toThrow();
    await setCatalogDiscontinued(next.session, [p.id], false);
    await resolveClearCases(next.id);
    expect((await next.db.get("priceListItems", next.row.id))!.matched_presentations?.some(c => c.product_id === p.id)).toBe(true);
    expect((await priceChangesRepo.listBySession(next.id)).find(c => c.product_id === p.id)?.status).toBe("pending");
  });
  it("se conserva al volver a importar mi catálogo y al restaurar un backup", async () => {
    const f = await fixture(); await setCatalogDiscontinued(f.session, [p.id], true);
    await closeComparison(f.id);
    const catalog = await f.db.getAllFromIndex("products", "bySupplier", "supplier");
    await syncCatalog("supplier", [{ code: p.code, description: p.description, unit: p.unit, brand: p.brand, currency: p.currency, current_price: 11, active: true }], "partial", {}, catalogRevision(catalog));
    expect((await f.db.get("products", p.id))!.supplier_discontinued).toBe(true);
    const backup = await exportBackup(); await f.db.clear("products"); await importBackup(backup);
    expect((await f.db.get("products", p.id))!.supplier_discontinued).toBe(true);
    expect((await f.db.get("products", other.id))!.supplier_discontinued).toBeUndefined();
  });
  it("se puede apartar un artículo aunque no exista ninguna fila del proveedor para vincular", async () => {
    const db = await getDB();
    const list = await priceListsRepo.create({ supplier_id: "supplier", file_name: "lista.csv", row_count: 0, status: "mapped", column_mapping: null });
    const id = await runMatchingForPriceList(list.id, "supplier");
    const session = (await comparisonSessionsRepo.get(id))!;
    await setCatalogDiscontinued(session, [p.id], true);
    expect((await db.get("products", p.id))!.supplier_discontinued).toBe(true);
    expect(await db.getAllFromIndex("priceListItems", "byPriceList", list.id)).toHaveLength(0);
    expect(await priceChangesRepo.listBySession(id)).toHaveLength(0);
    await setCatalogDiscontinued(session, [p.id], false);
    expect((await db.get("products", p.id))!.supplier_discontinued).toBe(false);
  });
  it("repetir la acción no duplica memoria ni agrega otra acción de deshacer", async () => {
    const f = await fixture(); await setCatalogDiscontinued(f.session, [p.id], true);
    const first = await latestUndoAction();
    await setCatalogDiscontinued(f.session, [p.id], true);
    expect(await latestUndoAction()).toEqual(first);
    expect(await f.db.getAll("equivalences")).toHaveLength(2);
  });
  it("no permite cambiar artículos ajenos ni una comparación cerrada", async () => {
    const f = await fixture(); const before = await f.db.getAll("products");
    await expect(setCatalogDiscontinued(f.session, ["foreign-own"], true)).rejects.toThrow("pertenecer");
    expect(await f.db.getAll("products")).toEqual(before);
    await closeComparison(f.id);
    await expect(setCatalogDiscontinued(f.session, [p.id], true)).rejects.toThrow("no está abierta");
    expect(await f.db.getAll("products")).toEqual(before);
  });
  it("un fallo al guardar revierte productos, vínculos y precios", async () => {
    const f = await fixture();
    const before = { products: await f.db.getAll("products"), rows: await f.db.getAll("priceListItems"), prices: await f.db.getAll("priceChanges") };
    const put = IDBObjectStore.prototype.put;
    const spy = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function(this: IDBObjectStore, ...args: Parameters<IDBObjectStore["put"]>) { if (this.name === "comparisonSessions") throw Error("fallo simulado"); return put.apply(this, args); });
    try { await expect(setCatalogDiscontinued(f.session, [p.id], true)).rejects.toThrow("fallo simulado"); } finally { spy.mockRestore(); }
    expect(await f.db.getAll("products")).toEqual(before.products);
    expect(await f.db.getAll("priceListItems")).toEqual(before.rows);
    expect(await f.db.getAll("priceChanges")).toEqual(before.prices);
  });
});
