import "fake-indexeddb/auto";
import ExcelJS from "exceljs";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ImportCatalogForm from "@/features/catalog/ImportCatalogForm";
import ResultsPage from "../ResultsPage";
import { prepareCatalogImport } from "@/lib/catalogImport";
import { catalogDiscount, suggestCatalogColumnMapping } from "@/lib/catalogDiscount";
import { catalogRevision, syncCatalog } from "@/lib/catalogSync";
import { getDB, suppliersRepo, productsRepo, supplierColumnConfigRepo, priceListsRepo, priceListItemsRepo, priceChangesRepo, comparisonSessionsRepo } from "@/lib/db";
import { runMatchingForPriceList } from "@/lib/runMatching";
import { decidePriceChanges } from "@/lib/reviewActions";
import { exportCustomComparison } from "@/lib/exportPriceLists";
import { exportBackup, importBackup } from "@/lib/backup";
import type { Supplier } from "@/types/database";
let supplier: Supplier, renderer: ReactTestRenderer | undefined;
const mapping = { code: "Código", description: "Descripción", price: "Precio", discount: "Descuento" };
const money = { numberFormat: "dot_decimal" as const, currencyChoices: {}, askCurrency: false };
beforeEach(async () => {
  const db = await getDB(); for (const name of db.objectStoreNames) await db.clear(name);
  supplier = await suppliersRepo.create({ name: "Proveedor", code: "P", email: "", phone: "", active: true, default_currency: "ARS", price_includes_vat: false, vat_rate: 21, notes: "" });
});
afterEach(() => { if (renderer) act(() => renderer!.unmount()); renderer = undefined; vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const source = (discount: unknown) => ({ Código: "A", Descripción: "ARTICULO", Precio: 100, Descuento: discount });
async function catalog(discount: unknown = "10%") {
  const prepared = prepareCatalogImport([source(discount)], mapping, "ARS", money);
  const previous = await productsRepo.listBySupplier(supplier.id);
  await syncCatalog(supplier.id, prepared.products, "partial", {}, catalogRevision(previous));
  return (await productsRepo.listBySupplier(supplier.id))[0];
}
describe("descuento opcional de OneSoft", () => {
  it("sugiere la columna sin confundir Desc% con la descripción", () => {
    expect(suggestCatalogColumnMapping(["Código", "Desc%", "Descripción", "Precio"])).toMatchObject({ description: "Descripción", discount: "Desc%" });
    expect(suggestCatalogColumnMapping(["Código", "Desc", "Precio", "Dcto."])).toMatchObject({ description: "Desc", discount: "Dcto." });
  });
  it.each(["10%", "10+5", "12,5", 0, "0%"])("conserva %s como dato y mantiene el precio 100", value => {
    const prepared = prepareCatalogImport([source(value)], mapping, "ARS", money);
    expect(prepared.errors).toEqual([]); expect(prepared.products[0]).toMatchObject({ discount: String(value), current_price: 100 });
  });
  it("respeta el formato porcentual de Excel y distingue vacío de cero", () => {
    expect(catalogDiscount(source(0.1), "Descuento", { sheet: "Hoja1", row: 2, formatted: { Descuento: "10,00%" } })).toBe("10,00%");
    expect(catalogDiscount(source(""), "Descuento")).toBeNull();
    expect(catalogDiscount(source(0), "Descuento")).toBe("0");
    expect(catalogDiscount(source("10%"))).toBeNull();
    const prepared = prepareCatalogImport([source(0.1)], mapping, "ARS", money, [{ sheet: "H", row: 2, formatted: { Descuento: "10%" } }]);
    expect(prepared.products[0].discount).toBe("10%");
  });
  it("actualiza el dato sin cambiar ID, variante o memoria y quita un descuento anterior si ya no se importa", async () => {
    const first = await catalog(); const db = await getDB();
    const memory = { id: "e", supplier_id: supplier.id, supplier_code: "PROV", product_id: first.id, decision: "confirmed" as const, origin: "manual" as const, confidence: 100, created_at: "", updated_at: "" };
    await db.put("equivalences", memory);
    expect((await catalog("15%"))).toMatchObject({ id: first.id, discount: "15%", current_price: 100 });
    const old = await productsRepo.listBySupplier(supplier.id);
    const prepared = prepareCatalogImport([source("15%")], { code: "Código", description: "Descripción", price: "Precio" }, "ARS", money);
    await syncCatalog(supplier.id, prepared.products, "partial", {}, catalogRevision(old));
    expect((await productsRepo.listBySupplier(supplier.id))[0]).toMatchObject({ id: first.id, discount: null, current_price: 100 });
    expect(await db.get("equivalences", "e")).toEqual(memory);
  });
  it("el importador permite elegir la columna, muestra la vista previa y recuerda el mapeo propio", async () => {
    vi.stubGlobal("window", { confirm: () => true, dispatchEvent: vi.fn() });
    const done = vi.fn();
    async function mount() {
      await act(async () => { renderer = create(<MemoryRouter><ImportCatalogForm supplierId={supplier.id} onDone={done}/></MemoryRouter>); });
      const file = new File(["Código;Descripción;Precio;Descuento;Condición;Moneda\nA;ARTICULO;100;5%;10%;ARS"], "onesoft.csv");
      await act(async () => { await renderer!.root.findByProps({ type: "file" }).props.onChange({ target: { files: [file] } }); });
    }
    await mount();
    const field = renderer!.root.findByProps({ "aria-label": "Descuento de OneSoft (opcional)" });
    expect(field.props.value).toBe("Descuento");
    act(() => field.props.onChange({ target: { value: "Condición" } }));
    expect(JSON.stringify(renderer!.toJSON())).toContain("10%");
    const partial = renderer!.root.findAllByProps({ type: "radio" })[1]; act(() => partial.props.onChange());
    await act(async () => { await renderer!.root.findAllByType("button").find(b => b.children.join("") === "Guardar catálogo actual")!.props.onClick(); });
    expect(done).toHaveBeenCalledOnce();
    expect((await productsRepo.listBySupplier(supplier.id))[0]).toMatchObject({ discount: "10%", current_price: 100 });
    expect((await supplierColumnConfigRepo.get(supplier.id))!.catalog_discount_column).toBe("Condición");
    act(() => renderer!.unmount()); await mount();
    expect(renderer!.root.findByProps({ "aria-label": "Descuento de OneSoft (opcional)" }).props.value).toBe("Condición");
    act(() => renderer!.root.findByProps({ "aria-label": "Descuento de OneSoft (opcional)" }).props.onChange({ target: { value: "" } }));
    act(() => renderer!.root.findAllByProps({ type: "radio" })[1].props.onChange());
    await act(async () => { await renderer!.root.findAllByType("button").find(b => b.children.join("") === "Guardar catálogo actual")!.props.onClick(); });
    expect((await productsRepo.listBySupplier(supplier.id))[0].discount).toBeNull();
    act(() => renderer!.unmount()); await mount();
    expect(renderer!.root.findByProps({ "aria-label": "Descuento de OneSoft (opcional)" }).props.value).toBe("");
  });
  it("comparación, aprobación, backup y Excel conservan el descuento sin aplicarlo otra vez", async () => {
    const product = await catalog("10%");
    const list = await priceListsRepo.create({ supplier_id: supplier.id, file_name: "lista.csv", row_count: 1, status: "mapped", column_mapping: null });
    await priceListItemsRepo.bulkCreate([{ price_list_id: list.id, supplier_code: "A", supplier_description: "ARTICULO", supplier_unit: "", supplier_brand: "", supplier_currency: "ARS", raw_price: "120", parsed_price: 120, parse_error: null, raw_data: {}, matched_product_id: null, match_state: "not_found", match_level: null, match_score: null }]);
    const id = await runMatchingForPriceList(list.id, supplier.id);
    let changes = await priceChangesRepo.listBySession(id);
    expect(changes[0]).toMatchObject({ old_price: 100, new_price: 120, diff_percent: 20, status: "pending" });
    vi.stubGlobal("window", { addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn() });
    await act(async () => { renderer = create(<MemoryRouter initialEntries={[`/comparisons/${id}`]}><Routes><Route path="/comparisons/:sessionId" element={<ResultsPage/>}/></Routes></MemoryRouter>); });
    expect(JSON.stringify(renderer!.toJSON())).toContain("Descuento OneSoft"); expect(JSON.stringify(renderer!.toJSON())).toContain("10%");
    expect(JSON.stringify(renderer!.toJSON())).toContain("Sin descuento informado por el proveedor");
    await decidePriceChanges([changes[0].id], "approved"); changes = await priceChangesRepo.listBySession(id);
    const item = (await priceListItemsRepo.listByPriceList(list.id))[0];
    let blob: Blob | null = null;
    vi.stubGlobal("document", { createElement: () => ({ click() {}, href: "", download: "" }) });
    vi.spyOn(URL, "createObjectURL").mockImplementation(value => { blob = value as Blob; return "blob:test"; }); vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    await exportCustomComparison([{ product, item, change: changes[0] }], "test.xlsx");
    const workbook = new ExcelJS.Workbook(); await workbook.xlsx.load(await blob!.arrayBuffer());
    expect(workbook.worksheets[0].columnCount).toBe(7); expect(workbook.worksheets[0].getRow(4).getCell(5).value).toBe(120);
    expect(workbook.worksheets[1].getRow(3).getCell(18).value).toBe("Descuento OneSoft (informativo)"); expect(workbook.worksheets[1].getRow(4).getCell(18).value).toBe("10%");
    expect((await comparisonSessionsRepo.get(id))!.catalog_snapshot![0].discount).toBe("10%");
    const backup = await exportBackup(); await importBackup(backup); expect((await productsRepo.get(product.id))!.discount).toBe("10%");
  });
});
