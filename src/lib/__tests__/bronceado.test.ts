import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { pieceAttributes, comparePiece } from "../pieceIdentity";
import { getDB, priceListsRepo, priceChangesRepo, comparisonSessionsRepo } from "../db";
import { runMatchingForPriceList } from "../runMatching";
import { resolveClearCases } from "../recalculateDictionary";
import { resultStatus } from "../resultFilters";
import { presentationReviewReason } from "../presentationReview";
import { latestUndoAction, undoLastAction } from "../undoHistory";
import type { PriceListItem, Product } from "@/types/database";

const product: Product = { id: "own", supplier_id: "supplier", code: "L7804", description: "CEPILLO MANO BRONCEADO LUSQTOFF", unit: "", brand: "", currency: "USD", current_price: 1, active: true, created_at: "", updated_at: "" };
beforeEach(async () => {
  const db = await getDB(); for (const name of db.objectStoreNames) await db.clear(name);
  await db.put("suppliers", { id: "supplier", name: "Proveedor", code: "", email: "", phone: "", active: true, default_currency: "USD", price_includes_vat: false, vat_rate: 21, notes: "", created_at: "", updated_at: "" });
  await db.put("products", product);
});
async function fixture(price = 1, own = product.description, incoming = "CEPILLO CURVO DE ACERO BRONC") {
  const db = await getDB(); const p = { ...product, description: own }; await db.put("products", p);
  const list = await priceListsRepo.create({ supplier_id: "supplier", file_name: "lista.xlsx", row_count: 1, status: "mapped", column_mapping: null });
  const item: PriceListItem = { id: "row", price_list_id: list.id, supplier_code: "L7804", supplier_description: incoming, supplier_unit: "", supplier_brand: "", supplier_currency: "USD", parsed_price: price, raw_price: String(price), parse_error: null, raw_data: {}, match_state: "not_found", matched_product_id: null, match_level: null, match_score: null, created_at: "", price_basis: { mode: "unit", quantity_source: "unknown", quoted_quantity: 1, original_base: "", original_amount: price, unit_price: price, packaging_quantity: null } };
  await db.put("priceListItems", item);
  const id = await runMatchingForPriceList(list.id, "supplier");
  async function current() { return { item: (await db.get("priceListItems", item.id))!, product: p, change: (await priceChangesRepo.listBySession(id))[0] ?? null }; }
  return { db, id, p, current };
}
describe("acabado bronceado y descripción truncada", () => {
  it.each(["BRONC", "BRONC.", "BRONCEADO", "BRONCEADA"])("%s representa acabado, no material bronce", description => {
    expect(pieceAttributes("CEPILLO " + description)).toMatchObject({ finish: "Bronceado" });
    expect(pieceAttributes("CEPILLO " + description).material).toBeUndefined();
    expect(pieceAttributes("CEPILLO DE ACERO " + description)).toMatchObject({ material: "Acero", finish: "Bronceado" });
  });
  it("mantiene bronce macizo distinto de acero y no interpreta cualquier palabra truncada", () => {
    expect(pieceAttributes("CEPILLO DE BRONCE").material).toBe("Bronce");
    expect(pieceAttributes("CEPILLO DE BRONCE").finish).toBeUndefined();
    expect(pieceAttributes("CEPILLO BRONCOTEX").finish).toBeUndefined();
    const item = { supplier_description: "CEPILLO DE ACERO BRONC" } as PriceListItem;
    expect(comparePiece(product, item).differences).toEqual([]);
    expect(comparePiece({ ...product, description: "CEPILLO DE BRONCE" }, item).differences).toContain("Material: Bronce → Acero");
  });
  it.each([[1, "unchanged"], [1.2, "pending"], [1.3, "pending"], [1.31, "presentations"]] as const)("L7804 a %s: usa la variación de precio sin una falsa excepción de material", async (price, status) => {
    const f = await fixture(price); const r = await f.current();
    expect(r.item.match_state).toBe("safe");
    expect(r.item.matched_presentations?.[0]).toMatchObject({ supplier_quantity: 1, own_quantity: 1 });
    expect(r.change).toMatchObject({ new_price: price, status: "pending" });
    expect(resultStatus(r)).toBe(status);
    if (status === "presentations") expect(presentationReviewReason(r.item, r.product, r.change)).toContain("+31%");
    expect((await comparisonSessionsRepo.get(f.id))!.approved_changes).toBe(0);
  });
  it.each(["exact_code", "normalized_code", "code_prefix"] as const)("repara la alerta antigua con vínculo %s y puede deshacerse", async level => {
    const f = await fixture(); const before = await f.current();
    const old = { ...before.item, match_state: "review" as const, match_level: level, review_reason: "Diferencias de identidad: Material: Bronce → Acero", matched_presentations: undefined, quantity_review: { own: "Falta confirmar qué artículo corresponde antes de resolver sus cantidades." } };
    await f.db.put("priceListItems", old);
    for (const c of await priceChangesRepo.listBySession(f.id)) await f.db.delete("priceChanges", c.id);
    expect(await resolveClearCases(f.id)).toMatchObject({ resolved: 1, unchanged: 1, requiresReview: 0 });
    const after = await f.current(); expect(resultStatus(after)).toBe("unchanged");
    expect(after.item.review_reason).toBe(""); expect(after.item.quantity_review).toBeUndefined();
    expect(after.change!.status).toBe("pending");
    const once = await f.current();
    expect((await resolveClearCases(f.id)).resolved).toBe(0);
    expect(await f.current()).toEqual(once);
    expect(await f.db.getAll("equivalences")).toHaveLength(0);
    await undoLastAction((await latestUndoAction())!.id);
    expect((await f.current()).item).toEqual(old);
    expect(await priceChangesRepo.listBySession(f.id)).toHaveLength(0);
  });
  it.each([
    ["candidato débil", "code_family", "Diferencias de identidad: Material: Bronce → Acero"],
    ["otra duda de identidad", "exact_code", "Más de un candidato compatible"],
  ] as const)("no elimina %s aunque el precio coincida", async (_name, level, reason) => {
    const f = await fixture(); const r = await f.current();
    await f.db.put("priceListItems", { ...r.item, match_state: "review", match_level: level, review_reason: reason, matched_presentations: undefined });
    await resolveClearCases(f.id);
    expect((await f.current()).item.match_state).toBe("review");
  });
  it.each([
    ["CEPILLO DE BRONCE", "CEPILLO DE ACERO BRONC"],
    ['PARKER C/FIJADORA 8 X 1/4"', 'PARKER C/FIJADORA 8 X 1 1/4"'],
  ])("no oculta diferencias reales con el mismo precio: %s", async (own, incoming) => {
    const f = await fixture(1, own, incoming);
    expect(resultStatus(await f.current())).toBe("identification");
    await resolveClearCases(f.id);
    expect(resultStatus(await f.current())).toBe("identification");
  });
});
