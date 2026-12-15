import "fake-indexeddb/auto";
import { IDBObjectStore } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDB, suppliersRepo, productsRepo, comparisonSessionsRepo, priceListItemsRepo, priceChangesRepo, supplierColumnConfigRepo } from "../db";
import { buildSupplierPreview, persistSupplierImport, mappingFromConfig, acceptedImportRows } from "../supplierImport";
import { pieceAttributes, comparePiece, familyProposals, groupPieces, ownPresentationQuantity } from "../pieceIdentity";
import { savePieceLinks } from "../pieceLinks";
import { applyComparisonSupplement } from "../comparisonSupplement";
import { runMatchingForPriceList } from "../runMatching";
import { convertPresentationPrice } from "../presentationConversions";
import { decidePriceChanges } from "../reviewActions";
import { exportBackup, importBackup } from "../backup";
import { latestUndoAction, undoLastAction } from "../undoHistory";
import type { ParsedFile } from "../fileParsing";
import type { FamilyEquivalence, PriceListItem, Product } from "@/types/database";
const money = { numberFormat: "comma_decimal" as const, currencyChoices: { "Sin moneda indicada": "ARS" as const }, askCurrency: true };
const mapping = { code: "Código", alternateCode: "Alternativo", description: "Descripción", price: "Precio", base: "Base" };
const options = { mode: "quoted" as const, baseRules: {} };
function parsed(rows: Record<string, unknown>[]): ParsedFile { return { headers: Object.keys(rows[0] ?? {}), rows, headerRowIndex: 2, sources: rows.map((_, i) => ({ sheet: "Efepe", row: i + 4 })) }; }
function row(code = "", alternate = "118.196.1001", price: unknown = "173.380,64", base = "UN.01000", description = "GANCHO P/TECHO J 60 MM (cant.100)") {
  return { Código: code, Alternativo: alternate, Descripción: description, Precio: price, Base: base };
}
const product = (code: string, description: string, unit = "xU"): Product => ({ id: code, supplier_id: "s", code, description, unit, brand: "", currency: "ARS", current_price: 10, active: true, created_at: "", updated_at: "" });
const item = (code: string, description: string): PriceListItem => ({ id: code, supplier_code: code, supplier_description: description, supplier_unit: "", supplier_brand: "", supplier_currency: "ARS", price_list_id: "l", raw_price: "10", parsed_price: 10, parse_error: null, matched_product_id: null, match_level: null, match_score: null, match_state: "not_found", raw_data: {}, created_at: "" });
const family: FamilyEquivalence = { id: "family", own_label: "C/RED-FRE", supplier_label: "C/REDONDA ZN", created_at: "" };
beforeEach(async () => { const db = await getDB(); for (const name of db.objectStoreNames) await db.clear(name); });
async function fixture() {
  const supplier = await suppliersRepo.create({ name: "Efepe prueba", code: "E", email: "", phone: "", active: true, price_includes_vat: false, vat_rate: 21, default_currency: "ARS", notes: "" });
  const { records: products } = await productsRepo.bulkUpsertByCode(supplier.id, [1, 100].map(q => ({ code: "J60-" + q, description: "GANCHO P/TECHO J 60MM X" + (q === 1 ? "U" : "100U") + ".*", unit: q === 1 ? "xU" : "x100", brand: "", currency: "ARS" as const, current_price: q * 170, active: true })));
  const preview = buildSupplierPreview(parsed([row()]), mapping, money, options, "ARS");
  const listId = await persistSupplierImport(supplier.id, "prueba.csv", preview, mapping, money, options);
  const sessionId = await runMatchingForPriceList(listId, supplier.id);
  const session = (await comparisonSessionsRepo.get(sessionId))!, source = (await priceListItemsRepo.listByPriceList(listId))[0];
  const conversions = products.map(p => ({ product_id: p.id, supplier_quantity: 1000, own_quantity: p.unit === "xU" ? 1 : 100 }));
  return { supplier, products, source, session, conversions };
}
describe("importación Efepe", () => {
  it("conserva respaldo, puntos, barras, guiones, ceros y ubicación original; deduplica y expone conflictos", () => {
    const inputs = [row(), row(), row("", "118.196.1001", "174.000,00"), row("0001/A-02"), row("", "", "x"), row("BAD", "", "x")];
    let preview = buildSupplierPreview(parsed(inputs), mapping, money, options, "ARS");
    expect(preview.map(r => r.status)).toEqual(["conflict", "identical", "conflict", "valid", "omitted", "error"]);
    expect(preview[0].reason).toContain("Precio:");
    expect(preview[0].source).toEqual({ sheet: "Efepe", row: 4 });
    expect(preview[0].item?.supplier_code).toBe("118.196.1001");
    expect(preview[3].item?.supplier_code).toBe("0001/A-02");
    preview = buildSupplierPreview(parsed(inputs), mapping, money, options, "ARS", { "118.196.1001": 2 });
    expect(acceptedImportRows(preview).map(r => r.code)).toEqual(["118.196.1001", "0001/A-02"]);
  });
  it("separa millar, embalaje x100 y unidad; no redondea el precio intermedio", () => {
    const preview = buildSupplierPreview(parsed([row(), row("", "118.196.1004", "398,37", "Unidades", "GANCHO P/TECHO J 90 MM (cant.100)")]), mapping, money, options, "ARS");
    expect(preview[0].item?.price_basis).toMatchObject({ quoted_quantity: 1000, packaging_quantity: 100 });
    expect(preview[0].item?.price_basis?.unit_price).toBeCloseTo(173.38064, 10);
    expect(convertPresentationPrice(preview[0].item!.parsed_price!, 1000, 100)).toBe(17338.06);
    expect(convertPresentationPrice(preview[1].item!.parsed_price!, 1, 100)).toBe(39837);
    const unit = buildSupplierPreview(parsed([row("", "118.196.1001", 173.38)]), mapping, money, { ...options, mode: "unit" }, "ARS")[0].item!;
    const precise = buildSupplierPreview(parsed([row("", "PRECISE", 0.12345)]), mapping, money, { ...options, mode: "unit" }, "ARS")[0].item!;
    expect(convertPresentationPrice(precise.parsed_price!, 1, 1000)).toBe(123.45);
    expect(unit.price_basis?.quoted_quantity).toBe(1);
    expect(convertPresentationPrice(unit.parsed_price!, 1, 100)).toBe(17338);
  });
  it("señala una columna unitaria elegida como cotizada por millar", () => {
    const input = parsed([{ ...row(), Unitario: 173.38 }]);
    expect(buildSupplierPreview(input, { ...mapping, price: "Unitario" }, money, options, "ARS")[0].reason).toContain("evitar dividir dos veces");
    expect(buildSupplierPreview(input, { ...mapping, price: "Unitario" }, money, { ...options, mode: "unit" }, "ARS")[0].item?.parsed_price).toBe(173.38);
  });
  it("conserva bases desconocidas pendientes de diccionario y mantiene mapeos anteriores de una sola columna", async () => {
    for (const base of ["", "BULTO"]) {
      const pending = buildSupplierPreview(parsed([row("", "X", "100", base)]), mapping, money, options, "ARS")[0];
      expect(pending.item?.price_basis?.quantity_source).toBe("unknown");
      expect(pending.reason).toContain("Revisar cantidades");
    }
    expect(buildSupplierPreview(parsed([row("", "X", "100", "")]), mapping, money, { mode: "quoted", baseRules: { "": 1000 } }, "ARS")[0].item?.price_basis?.quoted_quantity).toBe(1000);
    const f = await fixture(), config = await supplierColumnConfigRepo.get(f.supplier.id);
    expect(config?.alternate_code_column).toBe("Alternativo");
    expect(mappingFromConfig({ ...config!, alternate_code_column: undefined, base_column: undefined }, ["Código", "Descripción", "Precio"], {})).toMatchObject({ code: "Código", price: "Precio" });
  });
});
describe("identidad de pieza y familia", () => {
  it("distingue ¼ de 1¼ con las descripciones reales Parker, y agrupa xU/x100U pegados al texto", () => {
    const own = product("137FIJ0000P0006", "PARKER 8x4.2x 1/4 CAB.FIJADORAx U*");
    const hundred = product("137FIJ0000P0006X100", "PARKER 8x4.2x 1/4 CAB.FIJADORAx100U*", "");
    expect(groupPieces([own, hundred])).toHaveLength(1);
    expect(ownPresentationQuantity(hundred)).toBe(100);
    expect(pieceAttributes(own.description)).toMatchObject({ diameter: 4.2, length: 6.35, head: "Fijadora" });
    expect(comparePiece(own, item("65PF806", "TORNILLO PARKER C/FIJAD 08 x 1/4 - 1000 / 20000")).compatible).toBe(true);
    const wrong = comparePiece(own, item("65PF832", "TORNILLO PARKER C/FIJAD 08 x 1.1/4 - 500 / 6000"));
    expect(wrong.differences.some(d => d.startsWith("Largo:"))).toBe(true);
    for (const length of ['1"1/4', "1.1/4", "1¼", "1 1/4"]) expect(pieceAttributes("PARKER 8 x " + length).length).toBe(31.75);
  });
  it("distingue calibre Parker de milímetros estimados y conserva avisos de medidas declaradas",()=>{
    const own = product("P14", "PARKER 14x6.4x 5/8 CAB.FIJADORA xU*");
    const provider = item("65PF1416", "TORNILLO PARKER C/FIJAD 14X 5/8 (cant.200)");
    const check = comparePiece(own, provider);
    expect(check.own).toMatchObject({gauge:14,diameter:6.4,diameterInferred:false});
    expect(check.supplier).toMatchObject({gauge:14,diameterInferred:true});
    expect(check.compatible).toBe(true);expect(check.supplier.measures).toContain("aprox.");
    expect(comparePiece(own,item("DECLARADO","PARKER 14x6.3x 5/8 CAB.FIJADORA")).differences.join()).toContain("Diámetro:");
    expect(comparePiece(own,item("OTRO","TORNILLO PARKER C/FIJAD 12X 5/8")).differences.join()).toContain("Calibre:");
    expect(comparePiece(own,item("LARGO","TORNILLO PARKER C/FIJAD 14X 3/4")).differences.join()).toContain("Largo:");
  });
  it("propone 5521308 para ambas presentaciones y rechaza la cabeza fresada A021308/1 aun con precio igual", () => {
    const own = [product("TCR14000087", "TORNILLO C/RED-FRE D 1/4 x 3/4 xU*"), product("TCR14000088", "TORNILLO C/RED-FRE D 1/4 x 3/4 x100*", "x100")];
    const round = item("5521308", "TORNILLO C/REDONDA ZN 1/4 x 3/4 (cant.200)");
    const flat = item("A021308/1", "TORNILLO C/FRESADA ZN 1/4 x 3/4 (cant.200)");
    const proposals = familyProposals(own, [round, flat], family);
    expect(proposals).toHaveLength(1); expect(proposals[0].item?.supplier_code).toBe("5521308");
    expect(proposals[0].candidates.find(c => c.item.supplier_code === flat.supplier_code)?.check.differences.join()).toContain("Cabeza:");
  });
  it("revisa 108 presentaciones sintéticas sin usar el precio para identidad; ambiguas quedan fuera", () => {
    const products: Product[] = [], items: PriceListItem[] = [];
    for (let i = 1; i <= 54; i++) {
      for (const q of [1,100]) products.push(product("OWN-" + i + "-" + q, "TORNILLO C/RED-FRE 1/4 x " + i + ' MM x' + (q === 1 ? "U" : "100"), "x" + q));
      items.push(item("SUP-" + i, "TORNILLO C/REDONDA ZN 1/4 x " + i + " MM (cant.100)"));
    }
    const proposals = familyProposals(products, items, family);
    expect(proposals).toHaveLength(54); expect(proposals.filter(p => p.item).reduce((n,p) => n+p.products.length,0)).toBe(108);
    expect(familyProposals(products, [...items, { ...items[0], id: "duplicate", supplier_code: "DUP" }], family)[0].item).toBeNull();
  });
});
describe("vínculos, aprobación y complemento atómicos", () => {
  it("reemplaza dejando un solo vínculo activo por artículo propio y deshace resultados y memoria", async () => {
    const f = await fixture(); await savePieceLinks(f.session, [{ itemId: f.source.id, conversions: f.conversions }]);
    const db = await getDB(), other = { ...f.source, id: "new-provider", supplier_code: "NUEVO" };
    await db.put("priceListItems", other);
    const beforeItems = await priceListItemsRepo.listByPriceList(f.source.price_list_id), beforeChanges = await priceChangesRepo.listBySession(f.session.id);
    await savePieceLinks(f.session, [{ itemId: other.id, conversions: f.conversions }]);
    const after = await priceListItemsRepo.listByPriceList(f.source.price_list_id);
    for (const p of f.products) expect(after.filter(i => i.matched_presentations?.some(c => c.product_id === p.id))).toHaveLength(1);
    expect((await priceChangesRepo.listBySession(f.session.id)).every(c => c.status === "pending")).toBe(true);
    await undoLastAction((await latestUndoAction())!.id);
    expect(await priceListItemsRepo.listByPriceList(f.source.price_list_id)).toEqual(beforeItems);
    expect(await priceChangesRepo.listBySession(f.session.id)).toEqual(beforeChanges);
  });
  it("agrega cinco respaldos dos veces sin duplicar ni modificar los aprobados ajenos y conserva aprobación previa al cambiar importe", async () => {
    const f = await fixture(); await savePieceLinks(f.session, [{ itemId: f.source.id, conversions: f.conversions }]);
    await decidePriceChanges((await priceChangesRepo.listBySession(f.session.id)).map(c => c.id), "approved");
    const beforeChanges = await priceChangesRepo.listBySession(f.session.id);
    const supplement = buildSupplierPreview(parsed(Array.from({length:5}, (_, i) => row("", "118.196." + (1002 + i), "398,37", "Unidades", "GANCHO P/TECHO J " + (70 + i * 10) + " MM (cant.100)"))), mapping, money, options, "ARS");
    expect(await applyComparisonSupplement(f.session, "complemento", supplement)).toEqual({ added: 5, changed: 0, identical: 0 });
    expect(await applyComparisonSupplement(f.session, "complemento", supplement)).toEqual({ added: 0, changed: 0, identical: 5 });
    expect(await priceChangesRepo.listBySession(f.session.id)).toEqual(beforeChanges);
    expect(await priceListItemsRepo.listByPriceList(f.source.price_list_id)).toHaveLength(6);
    const updated = buildSupplierPreview(parsed([row("", "118.196.1001", "180.000,00")]), mapping, money, options, "ARS");
    await applyComparisonSupplement(f.session, "nuevo importe", updated);
    const changes = await priceChangesRepo.listBySession(f.session.id);
    expect(changes.every(c => c.status === "pending" && c.approval_history?.length === 1)).toBe(true);
    expect(changes.find(c => c.new_price === 18000)?.approval_history?.[0].price).toBe(17338.06);
  });
  it("exige confirmación explícita de diferencias, la registra sin texto y la reutiliza al ajustar cantidades", async()=>{
    const f=await fixture(), db=await getDB();
    const different={...f.source,id:"different",supplier_code:"DIF",supplier_description:"GANCHO P/TECHO J 90 MM (cant.100)"};
    await db.put("priceListItems",different);
    await expect(savePieceLinks(f.session,[{itemId:different.id,conversions:f.conversions}])).rejects.toThrow("Confirmá las diferencias");
    expect((await priceListItemsRepo.listByPriceList(f.source.price_list_id)).find(i=>i.id===different.id)?.matched_presentations).toBeUndefined();
    await savePieceLinks(f.session,[{itemId:different.id,conversions:f.conversions,confirmAttributeDifferences:true}]);
    await savePieceLinks(f.session,[{itemId:different.id,conversions:f.conversions.map(c=>({...c,own_quantity:c.own_quantity*2}))}]);
    const saved=(await priceListItemsRepo.listByPriceList(f.source.price_list_id)).find(i=>i.id===different.id)!;
    expect(saved.measure_exception).toMatchObject({reason:"Diferencias de atributos confirmadas manualmente"});
    expect(saved.measure_exception?.differences.join()).toContain("Largo:");
    expect(saved.matched_presentations?.map(c=>c.own_quantity)).toEqual(f.conversions.map(c=>c.own_quantity*2));
  });
  it("conserva el precio unitario del complemento aunque su columna difiera de la lista original", async () => {
    const f = await fixture(); await savePieceLinks(f.session, [{ itemId: f.source.id, conversions: f.conversions }]);
    const input = parsed([{ ...row("", "118.196.1001", 180000), Unitario: 180 }]);
    const preview = buildSupplierPreview(input, { ...mapping, price: "Unitario" }, money, { ...options, mode: "unit" }, "ARS");
    await applyComparisonSupplement(f.session, "columna unitaria", preview);
    const nextSession = await runMatchingForPriceList(f.source.price_list_id, f.supplier.id);
    expect((await priceChangesRepo.listBySession(nextSession)).map(c => c.new_price).sort((a,b) => a-b)).toEqual([180,18000]);
    expect((await priceListItemsRepo.listByPriceList(f.source.price_list_id))[0]).toMatchObject({raw_price:"180",source_price_column:"Unitario",parsed_price:180});
  });
  it("un fallo de escritura revierte todo el complemento y la comparación sigue consistente", async () => {
    const f = await fixture(), before = await exportBackup();
    const preview = buildSupplierPreview(parsed([row("", "FAIL")]), mapping, money, options, "ARS");
    const original = IDBObjectStore.prototype.put;
    const spy = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function(this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
      if ((value as PriceListItem)?.supplier_code === "FAIL") throw Error("Fallo de disco simulado");
      return original.call(this, value, key);
    });
    try { await expect(applyComparisonSupplement(f.session, "fallo", preview)).rejects.toThrow("Fallo de disco"); } finally { spy.mockRestore(); }
    expect(await exportBackup()).toMatchObject({ ...before, exported_at: expect.any(String) });
  });
  it("abre backups anteriores y conserva diccionario, cantidades y aprobados al incorporar campos opcionales", async () => {
    const f = await fixture(); await savePieceLinks(f.session, [{ itemId: f.source.id, conversions: f.conversions }]);
    await decidePriceChanges((await priceChangesRepo.listBySession(f.session.id)).map(c => c.id), "approved");
    const backup = await exportBackup();
    for (const row of backup.priceListItems as PriceListItem[]) { delete row.price_basis; delete row.source_row; delete row.code_source; }
    const db = await getDB(); for (const name of db.objectStoreNames) await db.clear(name);
    await importBackup({ ...backup, version: 1 });
    expect((await comparisonSessionsRepo.get(f.session.id))?.approved_changes).toBe(2);
    expect((await priceListItemsRepo.listByPriceList(f.source.price_list_id))[0].matched_presentations).toHaveLength(2);
  });
});
