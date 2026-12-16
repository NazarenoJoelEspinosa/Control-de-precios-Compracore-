import "fake-indexeddb/auto";
import Papa from "papaparse";
import ExcelJS from "exceljs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseSpreadsheetFile } from "../fileParsing";
import { buildSupplierPreview, persistSupplierImport, type SupplierImportOptions } from "../supplierImport";
import { getDB, suppliersRepo, productsRepo, priceListItemsRepo, priceChangesRepo, comparisonSessionsRepo } from "../db";
import { runMatchingForPriceList } from "../runMatching";
import { resolveClearCases } from "../recalculateDictionary";
import { automaticPresentationDecision } from "../automaticQuantities";
import { presentationQuantity } from "../presentationQuantity";
import { savePresentations } from "../savePresentations";
import { decidePriceChanges } from "../reviewActions";
import { resultStatus } from "../resultFilters";
import { presentationReviewReason } from "../presentationReview";
import { exportCustomComparison } from "../exportPriceLists";
import { exportAllResults, type ExportRow } from "../exportResults";
import type { PriceListItem, Product } from "@/types/database";
interface Scenario { own: string; incoming: string; ownUnit?: string; supplierUnit?: string; ownCode?: string; supplierCode?: string; base?: string; packaging?: string; price: number; previous: number; expected: number; quantities: [number, number]; mode?: "unit" | "quoted"; unitPrice?: boolean }
const cases: [string, Scenario][] = [
  ["LQCM245-8: un set de 245 piezas frente a un maletín", { own: "SET HERRAMIENTAS 245PZ LUSQTOFF*", incoming: "MALETIN CON 245 HERRAMIENTAS", ownCode: "LQCM245-8", supplierCode: "LQCM245-8", price: 70, previous: 70, expected: 70, quantities: [1, 1] }],
  ["L7804: bronceado frente a acero BRONC", { own: "CEPILLO MANO BRONCEADO LUSQTOFF", incoming: "CEPILLO CURVO DE ACERO BRONC", ownCode: "L7804", supplierCode: "L7804", price: 1, previous: 1, expected: 1, quantities: [1, 1] }],
  ["L6962: juego 6P frente a juego de 6", { own: "JUEGO DESTOR.AISLADO 6P LUSQTOFF", incoming: "(6)JUEGO DE 6 DESTORNILLADORES A", ownCode: "L6962", supplierCode: "L6962", price: 15, previous: 15, expected: 15, quantities: [1, 1] }],
  ["juego 10PCS frente a juego de 10", { own: "JUEGO HERRAMIENTAS 10PCS", incoming: "JUEGO DE 10 HERRAMIENTAS", price: 120, previous: 100, expected: 120, quantities: [1, 1] }],
  ["unidad → unidad", { own: "ARTICULO XU", incoming: "ARTICULO XU", price: 120, previous: 100, expected: 120, quantities: [1, 1] }],
  ["x100 → x100", { own: "TUERCA X100", incoming: "TUERCA X100", price: 1200, previous: 1100, expected: 1200, quantities: [100, 100] }],
  ["juego de 10 → juego de 10", { own: "JUEGO DE 10 PUNTAS", incoming: "JUEGO DE 10 PUNTAS", ownUnit: "juego", supplierUnit: "juego", price: 1200, previous: 1100, expected: 1200, quantities: [1, 1] }],
  ["juego de 10 indicado en las unidades", { own: "PUNTAS", incoming: "PUNTAS", ownUnit: "Juego de 10", supplierUnit: "Juego de 10", price: 1200, previous: 1100, expected: 1200, quantities: [1, 1] }],
  ["cantidades diferentes con alias ET", { own: "ARANDELA X100", incoming: "ARANDELA X1000", ownCode: "SKU", supplierCode: "ET-SKU", ownUnit: "x100", supplierUnit: "x1000", price: 12000, previous: 1100, expected: 1200, quantities: [1000, 100] }],
  ["base 1000 → código x100, embalaje 100", { own: "ARANDELA", ownCode: "ARAX100", supplierCode: "ARAX100", incoming: "ARANDELA CAJA DE 100", base: "UN.01000", packaging: "100", price: 12000, previous: 1100, expected: 1200, quantities: [1000, 100], mode: "quoted" }],
  ["precio unitario → x100, sin doble división", { own: "ARANDELA X100", incoming: "ARANDELA CAJA DE 100", base: "UN.01000", packaging: "100", unitPrice: true, price: 12, previous: 1100, expected: 1200, quantities: [1, 100] }],
  ["x200 → x100", { own: "TUERCA X100", incoming: "TUERCA X200", ownUnit: "x100", supplierUnit: "x200", price: 2400, previous: 1100, expected: 1200, quantities: [200, 100] }],
  ["ambos sin cantidad → unidad", { own: "REPUESTO GENERICO", incoming: "REPUESTO GENERICO", price: 120, previous: 100, expected: 120, quantities: [1, 1] }],
  ["misma cantidad y mismo precio → sin cambios", { own: "ARTICULO X100", incoming: "ARTICULO X100", price: 1200, previous: 1200, expected: 1200, quantities: [100, 100] }],
];
beforeEach(async () => { const db = await getDB(); for (const name of db.objectStoreNames) await db.clear(name); });
async function imported(example: Scenario, supplierName: string) {
  const supplier = await suppliersRepo.create({ name: supplierName, code: "P", email: "", phone: "", active: true, default_currency: "ARS", price_includes_vat: false, vat_rate: 21, notes: "", ignore_et_prefix: true });
  const own = await productsRepo.upsertByCode(supplier.id, { code: example.ownCode ?? "SKU", description: example.own, unit: example.ownUnit ?? "", brand: "", currency: "ARS", current_price: example.previous, active: true });
  const data = { Código: example.supplierCode ?? own.code, Descripción: example.incoming, Neto: example.price, Oferta: "", Base: example.base ?? "", Embalaje: example.packaging ?? "", Unidad: example.supplierUnit ?? "" };
  const csv = Papa.unparse([data], { delimiter: ";" });
  const parsed = await parseSpreadsheetFile({ name: "precios.csv", text: async () => csv } as File);
  const mapping = { code: "Código", description: "Descripción", price: "Neto", offerPrice: "Oferta", unit: "Unidad", ...(example.base !== undefined ? { base: "Base" } : {}), ...(example.packaging !== undefined ? { packaging: "Embalaje" } : {}) };
  const money = { numberFormat: "dot_decimal" as const, askCurrency: false, currencyChoices: {}, preferOffer: true };
  const options: SupplierImportOptions = { mode: example.mode ?? "unit", baseRules: {} };
  if (example.unitPrice) { parsed.headers[parsed.headers.indexOf("Neto")] = "Unitario"; parsed.rows[0].Unitario = parsed.rows[0].Neto; mapping.price = "Unitario"; }
  const preview = buildSupplierPreview(parsed, mapping, money, options, "ARS");
  expect(preview[0].item).toBeDefined();
  const listId = await persistSupplierImport(supplier.id, "precios.csv", preview, mapping, money, options);
  return { supplier, own, listId };
}
async function current(listId: string, sessionId: string, own: Product): Promise<ExportRow> {
  return { product: own, item: (await priceListItemsRepo.listByPriceList(listId))[0], change: (await priceChangesRepo.listBySession(sessionId)).find(c => c.product_id === own.id) ?? null };
}
describe.each(["Proveedor A", "Proveedor B"])("revisión por excepción: %s", supplierName => {
  it.each(cases)("importación y comparación abierta: %s", async (_name, example) => {
    const f = await imported(example, supplierName);
    const sessionId = await runMatchingForPriceList(f.listId, f.supplier.id);
    let r = await current(f.listId, sessionId, f.own);
    expect(r.item.matched_presentations?.[0]).toMatchObject({ supplier_quantity: example.quantities[0], own_quantity: example.quantities[1] });
    expect(r.change).toMatchObject({ new_price: example.expected, status: "pending" });
    const differentQuantity = example.quantities[0] !== example.quantities[1];
    expect(resultStatus(r)).toBe(differentQuantity ? "presentations" : example.previous === example.expected ? "unchanged" : "pending");
    expect(r.item.price_source).toBe("normal"); // Empty offer still falls back to net price.
    const db = await getDB();
    await db.put("priceListItems", { ...r.item, matched_presentations: undefined, ...(example.supplierCode === "ET-SKU" ? { match_state: "presentation_diff" as const } : {}), quantity_review: { [f.own.id]: "Confirmación exigida por una versión anterior." } });
    const summary = await resolveClearCases(sessionId);
    expect(summary).toMatchObject({ resolved: differentQuantity ? 0 : 1, requiresReview: differentQuantity ? 1 : 0 });
    r = await current(f.listId, sessionId, f.own);
    expect(r.change!.new_price).toBe(example.expected);
    expect(r.item.matched_presentations?.[0]).toMatchObject({ supplier_quantity: example.quantities[0], own_quantity: example.quantities[1] });
    expect((await resolveClearCases(sessionId)).resolved).toBe(0);
    expect(await priceChangesRepo.listBySession(sessionId)).toHaveLength(1);
    expect((await comparisonSessionsRepo.get(sessionId))!.approved_changes).toBe(0);
  });
});
describe("decisiones y estado compartido hasta exportar", () => {
  it("dict confirmado prevalece sobre el 1 de respaldo y una base explícita distinta exige revisar ambas", async () => {
    const example: Scenario = { own: "ARTICULO X100", incoming: "ARTICULO", ownCode: "EMXS4511X100", supplierCode: "ET-EMXS4511", price: 4000, previous: 950, expected: 1000, quantities: [400, 100] };
    const f = await imported(example, "Pronor"); const db = await getDB();
    await db.put("equivalences", { id: "memory", supplier_id: f.supplier.id, supplier_code: "EMXS4511", product_id: f.own.id, supplier_quantity: 400, own_quantity: 100, decision: "confirmed", origin: "manual", confidence: 100, created_at: "", updated_at: "" });
    const id = await runMatchingForPriceList(f.listId, f.supplier.id);
    let r = await current(f.listId, id, f.own); expect(r.change!.new_price).toBe(1000); expect(resultStatus(r)).toBe("pending");
    await db.put("priceListItems", { ...r.item, price_basis: { ...r.item.price_basis!, quantity_source: "column", original_base: "Unidades" } });
    expect((await resolveClearCases(id)).requiresReview).toBe(1);
    r = await current(f.listId, id, f.own); expect(r.item.matched_presentations?.[0].basis_conflict).toEqual({ imported: 1, learned: 400 });
    await expect(decidePriceChanges([r.change!.id], "approved")).rejects.toThrow("presentación");
    expect((await db.get("equivalences", "memory"))!.supplier_quantity).toBe(400);
  });
  it.each([
    ["falta base del proveedor", "ARTICULO X100", "ARTICULO", "precio del proveedor"],
    ["falta cantidad propia", "ARTICULO", "ARTICULO X100", "incluye tu presentación"],
    ["cantidades propias contradictorias", "ARTICULO X100", "ARTICULO", "contradictorias"],
  ])("%s: queda fuera de listos y de aprobar", async (name, own, incoming, reason) => {
    const f = await imported({ own, incoming, ownUnit: name.includes("contradictorias") ? "U" : "", price: 120, previous: 100, expected: 0, quantities: [0, 0] }, "Genérico");
    const id = await runMatchingForPriceList(f.listId, f.supplier.id); const r = await current(f.listId, id, f.own);
    expect(resultStatus(r)).toBe("presentations"); expect(presentationReviewReason(r.item, f.own, r.change)).toContain(reason);
    expect((await resolveClearCases(id)).requiresReview).toBe(1);
    if (r.change) await expect(decidePriceChanges([r.change.id], "approved")).rejects.toThrow();
  });
  it("un vínculo ambiguo no se confirma sólo por coincidir las cantidades", async () => {
    const f = await imported({ own: "ARTICULO X100", incoming: "ARTICULO X100", ownUnit: "x100", supplierUnit: "x100", price: 1200, previous: 1100, expected: 1200, quantities: [100, 100] }, "Genérico");
    const db = await getDB(); await db.put("products", { ...f.own, id: "other", description: "ARTICULO X10", unit: "x10" });
    const id = await runMatchingForPriceList(f.listId, f.supplier.id); const r = await current(f.listId, id, f.own);
    expect(r.item.matched_product_id).toBeNull(); expect(resultStatus(r)).toBe("presentations");
    expect((await resolveClearCases(id)).requiresReview).toBe(1); expect(await priceChangesRepo.listBySession(id)).toHaveLength(0);
  });
  it("aprobar no puede saltear una identidad pendiente aunque el precio y las cantidades sean válidos", async () => {
    const f = await imported(cases[0][1], "Genérico"); const id = await runMatchingForPriceList(f.listId, f.supplier.id);
    const r = await current(f.listId, id, f.own); const db = await getDB();
    await db.put("priceListItems", { ...r.item, match_state: "review" });
    await expect(decidePriceChanges([r.change!.id], "approved")).rejects.toThrow("identificación");
    expect((await priceChangesRepo.listBySession(id))[0].status).toBe("pending");
  });
  it("evalúa límites sobre el convertido: una suba grande no puede aprobarse", async () => {
    const f = await imported({ own: "ARTICULO X100", incoming: "ARTICULO CAJA DE 100", base: "UN.01000", mode: "quoted", price: 50000, previous: 1000, expected: 5000, quantities: [1000, 100] }, "Genérico");
    const id = await runMatchingForPriceList(f.listId, f.supplier.id); let r = await current(f.listId, id, f.own);
    expect(r.change!.new_price).toBe(5000); expect(resultStatus(r)).toBe("presentations");
    expect(presentationReviewReason(r.item, f.own, r.change)).toContain("400%");
    await expect(decidePriceChanges([r.change!.id], "approved")).rejects.toThrow("presentación");
    expect((await resolveClearCases(id)).ready).toBe(0);
    r = await current(f.listId, id, f.own); expect(resultStatus(r)).toBe("presentations");
  });
  it("conserva la precisión de la base de origen y redondea sólo el resultado final", async () => {
    const f = await imported({ own: "GANCHO X100", incoming: "GANCHO (cant.100)", base: "UN.01000", packaging: "100", price: 173380.64, previous: 17000, expected: 17338.06, quantities: [1000, 100], mode: "quoted" }, "Efepe");
    const id = await runMatchingForPriceList(f.listId, f.supplier.id); const r = await current(f.listId, id, f.own);
    expect(r.item.price_basis?.unit_price).toBeCloseTo(173.38064, 8); expect(r.change!.new_price).toBe(17338.06);
  });
  it("importar → identificar → convertir → aprobar → Excel usa el mismo precio y estado", async () => {
    const f = await imported(cases.find(([, example]) => example.base === "UN.01000" && example.mode === "quoted")![1], "Genérico"); const id = await runMatchingForPriceList(f.listId, f.supplier.id);
    let r = await current(f.listId, id, f.own); expect(resultStatus(r)).toBe("presentations");
    await savePresentations((await comparisonSessionsRepo.get(id))!, r.item, r.item.matched_presentations!);
    r = await current(f.listId, id, f.own);
    expect(resultStatus(r)).toBe("pending");
    await decidePriceChanges([r.change!.id], "approved"); r = await current(f.listId, id, f.own); expect(resultStatus(r)).toBe("approved");
    let blob: Blob | null = null;
    vi.stubGlobal("document", { createElement: () => ({ click() {}, href: "", download: "" }) });
    const create = vi.spyOn(URL, "createObjectURL").mockImplementation(value => { blob = value as Blob; return "blob:test"; });
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    try {
      await exportCustomComparison([r], "test.xlsx");
      const workbook = new ExcelJS.Workbook(); await workbook.xlsx.load(await blob!.arrayBuffer());
      expect(workbook.worksheets[0].getRow(4).getCell(1).value).toBe(f.own.code);
      expect(workbook.worksheets[0].getRow(4).getCell(5).value).toBe(1200);
      expect(workbook.worksheets[1].getRow(4).getCell(6).value).toBe(1200);
      expect(workbook.worksheets[1].getRow(4).getCell(14).value).toContain("x1000 → x100");
      const blocked = { ...r, item: { ...r.item, quantity_review: { [f.own.id]: "Revisar cantidades" } } };
      await expect(exportCustomComparison([blocked], "blocked.xlsx")).rejects.toThrow("No hay cambios");
      await exportAllResults([blocked], "all.xlsx"); const all = new ExcelJS.Workbook(); await all.xlsx.load(await blob!.arrayBuffer());
      expect(all.worksheets[0].getRow(4).getCell(13).value).toBe("Revisar cantidades");
    } finally { create.mockRestore(); revoke.mockRestore(); vi.unstubAllGlobals(); }
  });
});
describe("interpretación de cantidades sin confundir medidas ni embalajes", () => {
  const p = { id: "p", code: "SKU", description: "ARTICULO", unit: "" } as Product;
  const item = { matched_product_id: "p", match_state: "safe", supplier_description: "ARTICULO", supplier_unit: "", match_level: "exact_code" } as PriceListItem;
  it.each(["TORNILLO M6 X 100 MM", "PARKER 8x4.2x 1/4", "ARANDELA 0.25 X 08.0 X 1.25", "EQUIPO 1000W"])("%s no declara una presentación", description => {
    expect(presentationQuantity(description, "").indicated).toBe(false);
    expect(automaticPresentationDecision({ ...item, supplier_description: description }, { ...p, description }).conversion).toMatchObject({ supplier_quantity: 1, own_quantity: 1 });
  });
  it("sin cantidad no significa desconocer un dato que sí se declaró", () => {
    for (const description of ["ARTICULO CAJA", "ARTICULO PACK", "ARTICULO JUEGO", "ARTICULO X0"]) expect(automaticPresentationDecision({ ...item, supplier_description: description }, p).conversion).toBeNull();
    expect(presentationQuantity("ARTICULO (cant.100)", "", "", true).quantity).toBeNull();
    expect(presentationQuantity("ARTICULO CAJA DE 100", "", "", true).quantity).toBeNull();
  });
  it("no borra dudas de identidad para resolver una cantidad", () => {
    expect(automaticPresentationDecision({ ...item, match_state: "review" }, p).conversion).toBeNull();
    expect(automaticPresentationDecision({ ...item, match_state: "presentation_diff", match_level: "code_family" }, p).conversion).toBeNull();
  });
});

describe("herramientas y juegos no son tornillos", () => {
  it.each(["DESTORNILLADOR", "JUEGO DE 6 DESTORNILLADORES A"])("%s no activa las medidas de bulonería", async description => {
    const { pieceAttributes } = await import("../pieceIdentity");
    expect(pieceAttributes(description).type).toBeUndefined();
    expect(pieceAttributes("TORNILLO CABEZA REDONDA").type).toBe("Tornillo");
  });
  it("6P se interpreta como cantidad sin confundir potencia, pulgadas ni medidas", () => {
    expect(presentationQuantity("JUEGO DESTOR.AISLADO 6P LUSQTOFF", "")).toMatchObject({ quantity: 1, contents: 6, commercialSet: true });
    expect(presentationQuantity("JUEGO 6P X100", "")).toMatchObject({ quantity: 100, contents: 6 });
    expect(presentationQuantity("EQUIPO 6PULG 1000W", "").quantity).toBeNull();
  });
});
