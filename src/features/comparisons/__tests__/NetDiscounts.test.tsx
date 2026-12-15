import "fake-indexeddb/auto";
import ExcelJS from "exceljs";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import ImportCatalogForm from "@/features/catalog/ImportCatalogForm";
import SupplierImport from "@/components/SupplierImport";
import { parseDiscount, discountedAmount, compareDiscounts } from "@/lib/discounts";
import { prepareCatalogImport } from "@/lib/catalogImport";
import { suggestCatalogColumnMapping } from "@/lib/catalogDiscount";
import { catalogRevision, syncCatalog } from "@/lib/catalogSync";
import { getDB, suppliersRepo, productsRepo, supplierColumnConfigRepo, priceListItemsRepo, priceChangesRepo, comparisonSessionsRepo } from "@/lib/db";
import { buildSupplierPreview, persistSupplierImport, type SupplierImportOptions } from "@/lib/supplierImport";
import { runMatchingForPriceList } from "@/lib/runMatching";
import { resolveClearCases } from "@/lib/recalculateDictionary";
import { resultStatus } from "@/lib/resultFilters";
import { decidePriceChanges } from "@/lib/reviewActions";
import { exportCustomComparison, exportUpdatePriceList } from "@/lib/exportPriceLists";
import { applyComparisonSupplement } from "@/lib/comparisonSupplement";
import { exportBackup, importBackup } from "@/lib/backup";
import type { Supplier } from "@/types/database";
let supplier: Supplier, renderer: ReactTestRenderer | undefined;
const money = { numberFormat: "dot_decimal" as const, currencyChoices: {}, askCurrency: false };
const catalogMap = { code: "Código", description: "Descripción", price: "Precio", discount: "Desc. 1%" };
const incomingMap = { code: "Código", description: "Descripción", price: "Precio", offerPrice: "Oferta", discount: "Descuento", base: "Base" };
const options: SupplierImportOptions = { mode: "quoted", baseRules: {}, discountMode: "before_discount" };
function source(discount: unknown = "8.8", price = 1000, offer: unknown = "") { return { Código: "A", Descripción: "ARTICULO", Precio: price, Descuento: discount, Oferta: offer, Base: "Unidades" }; }
function parsed(rows: ReturnType<typeof source>[]) { return { headers: Object.keys(rows[0]), rows, headerRowIndex: 0 }; }
beforeEach(async () => { const db = await getDB(); for (const name of db.objectStoreNames) await db.clear(name); supplier = await suppliersRepo.create({ name: "Prueba", code: "P", email: "", phone: "", active: true, default_currency: "ARS", price_includes_vat: false, vat_rate: 21, notes: "" }); });
afterEach(() => { if (renderer) act(() => renderer!.unmount()); renderer = undefined; vi.restoreAllMocks(); vi.unstubAllGlobals(); });
async function fixture(ownDiscount = "9", incomingDiscount = "8.8") {
  const prepared = prepareCatalogImport([{ Código: "A", Descripción: "ARTICULO", Precio: 1000, "Desc. 1%": ownDiscount }], catalogMap, "ARS", { ...money, discountMode: "before_discount" });
  expect(prepared.errors).toEqual([]); await syncCatalog(supplier.id, prepared.products, "complete", {}, catalogRevision([]));
  const own = (await productsRepo.listBySupplier(supplier.id))[0];
  const preview = buildSupplierPreview(parsed([source(incomingDiscount)]), incomingMap, money, options, "ARS");
  const listId = await persistSupplierImport(supplier.id, "proveedor.csv", preview, incomingMap, money, options);
  const sessionId = await runMatchingForPriceList(listId, supplier.id);
  return { own, listId, sessionId, session: (await comparisonSessionsRepo.get(sessionId))! };
}
describe("descuentos y comparación de netos", () => {
  it.each([["9", 0.91], ["9%", 0.91], ["12,5%", 0.875], ["10+5", 0.855], ["20% + 10%", 0.72], ["0", 1], ["100%", 0]] as const)("interpreta %s", (value, factor) => { expect(parseDiscount(value).factor).toBeCloseTo(factor, 12); });
  it.each(["", "-5", "101", "10/5", "texto", "10+", "$10"])("rechaza %s si se debe aplicar", value => { expect(() => discountedAmount(100, value, "before_discount")).toThrow(); });
  it("informativo y ya neto no vuelven a descontar; el vacío exige una decisión explícita", () => {
    expect(discountedAmount(100, "10", "informative")).toBe(100); expect(discountedAmount(100, "10", "net")).toBe(100);
    expect(() => discountedAmount(100, null, "before_discount")).toThrow("Falta el descuento");
    expect(discountedAmount(100, null, "before_discount", true)).toBe(100);
    expect(suggestCatalogColumnMapping(["Articulo", "Descripcion", "Precio", "Desc. 1%"]).discount).toBe("Desc. 1%");
  });
  it("distingue mismo descuento, equivalencia, cambio y condición no informada", () => {
    expect(compareDiscounts("9,00%", "9")).toBe("Mismo descuento");
    expect(compareDiscounts("10+5", "14.5%")).toBe("Descuentos equivalentes");
    expect(compareDiscounts("9", "8.8")).toContain("Cambió");
    expect(compareDiscounts("9", "")).toContain("Sin descuento informado por el proveedor");
  });
  it("lista 1000 con 9% frente a 8,8% compara 910 con 912 y no -8,8%", async () => {
    const f = await fixture(); const item = (await priceListItemsRepo.listByPriceList(f.listId))[0]; const [change] = await priceChangesRepo.listBySession(f.sessionId);
    expect(f.own).toMatchObject({ price_before_discount: 1000, discount: "9", discount_mode: "before_discount", current_price: 910 });
    expect(item.price_basis).toMatchObject({ original_amount: 1000, net_amount: 912, unit_price: 912 });
    expect(change).toMatchObject({ old_price: 910, new_price: 912, diff_percent: 0.22, status: "pending" });
    expect(resultStatus({ item, product: f.own, change })).toBe("pending");
    await resolveClearCases(f.sessionId); expect((await priceChangesRepo.listBySession(f.sessionId))[0].new_price).toBe(912);
    expect((await supplierColumnConfigRepo.get(supplier.id))!.discount_mode).toBe("before_discount");
    const next = await runMatchingForPriceList(f.listId, supplier.id); expect((await priceChangesRepo.listBySession(next))[0].new_price).toBe(912);
  });
  it("mismo descuento y mismo neto va a Sin cambios, sin aprobar nada", async () => {
    const f = await fixture("9", "9"); const [item] = await priceListItemsRepo.listByPriceList(f.listId); const [change] = await priceChangesRepo.listBySession(f.sessionId);
    expect(resultStatus({ item, product: f.own, change })).toBe("unchanged"); expect(f.session.approved_changes).toBe(0);
  });
  it("descuentos equivalentes con la misma lista mantienen el mismo neto", async () => {
    const f = await fixture("10+5", "14.5"); const [item] = await priceListItemsRepo.listByPriceList(f.listId); const [change] = await priceChangesRepo.listBySession(f.sessionId);
    expect(change).toMatchObject({ old_price: 855, new_price: 855 }); expect(resultStatus({ item, product: f.own, change })).toBe("unchanged");
  });
  it("los límites se aplican a la diferencia neta aunque el precio de lista no cambie", async () => {
    const f = await fixture("90", "0"); const [item] = await priceListItemsRepo.listByPriceList(f.listId); const [change] = await priceChangesRepo.listBySession(f.sessionId);
    expect(change).toMatchObject({ old_price: 100, new_price: 1000, diff_percent: 900 });
    expect(resultStatus({ item, product: f.own, change })).toBe("presentations"); await expect(decidePriceChanges([change.id], "approved")).rejects.toThrow("presentación");
  });
  it("vacíos e inválidos bloquean aplicar descuento salvo la confirmación explícita de vacío igual a cero", () => {
    expect(buildSupplierPreview(parsed([source("")]), incomingMap, money, options, "ARS")[0].status).toBe("error");
    expect(buildSupplierPreview(parsed([source("")]), incomingMap, money, { ...options, emptyDiscountIsZero: true }, "ARS")[0].item!.parsed_price).toBe(1000);
    const old = prepareCatalogImport([{ Código: "A", Descripción: "ARTICULO", Precio: 100, "Desc. 1%": 0.1 }], catalogMap, "ARS", { ...money, discountMode: "before_discount" }, [{ sheet: "H", row: 2, formatted: { "Desc. 1%": "10%" } }]);
    expect(old.products[0].current_price).toBe(90);
  });
  it("respeta la oferta ya neta y el respaldo normal, con opción explícita para descontar también la oferta", () => {
    const offerMoney = { ...money, preferOffer: true };
    let row = buildSupplierPreview(parsed([source("10", 1000, 850)]), incomingMap, offerMoney, options, "ARS")[0].item!;
    expect(row.parsed_price).toBe(850); expect(row.discount_applied).toBe(false);
    row = buildSupplierPreview(parsed([source("10", 1000, "")]), incomingMap, offerMoney, options, "ARS")[0].item!;
    expect(row.parsed_price).toBe(900); expect(row.price_source).toBe("normal");
    row = buildSupplierPreview(parsed([source("10", 1000, 850)]), incomingMap, offerMoney, { ...options, discountOffers: true }, "ARS")[0].item!;
    expect(row.parsed_price).toBe(765);
  });
  it("descuenta antes de convertir presentaciones y mantiene precisión intermedia", async () => {
    const ownInput = prepareCatalogImport([{ Código: "A", Descripción: "ARTICULO X100", Precio: 1200, "Desc. 1%": "10" }], catalogMap, "ARS", { ...money, discountMode: "before_discount" });
    await syncCatalog(supplier.id, ownInput.products, "complete", {}, catalogRevision([]));
    const data = { ...source("10", 12345.678), Base: "UN.01000", Descripción: "ARTICULO (cant.100)" };
    const preview = buildSupplierPreview(parsed([data]), incomingMap, money, options, "ARS");
    expect(preview[0].item!.price_basis!.unit_price).toBeCloseTo(11.1111102, 9);
    const list = await persistSupplierImport(supplier.id, "base.csv", preview, incomingMap, money, options); const id = await runMatchingForPriceList(list, supplier.id);
    expect((await priceChangesRepo.listBySession(id))[0]).toMatchObject({ old_price: 1080, new_price: 1111.11 });
  });
  it("un descuento nuevo en un complemento deja el nuevo neto pendiente y conserva la aprobación anterior", async () => {
    const f = await fixture(); const [change] = await priceChangesRepo.listBySession(f.sessionId); await decidePriceChanges([change.id], "approved");
    const preview = buildSupplierPreview(parsed([source("10")]), incomingMap, money, options, "ARS");
    await applyComparisonSupplement(f.session, "nuevo descuento", preview);
    const [updated] = await priceChangesRepo.listBySession(f.sessionId); expect(updated).toMatchObject({ new_price: 900, status: "pending" }); expect(updated.approval_history![0].price).toBe(912);
    await applyComparisonSupplement(f.session, "repetido", preview); expect(await priceChangesRepo.listBySession(f.sessionId)).toHaveLength(1);
  });
  it("el Excel identifica los netos y conserva lista, descuentos y precio elegido en el detalle", async () => {
    const f = await fixture(); let [change] = await priceChangesRepo.listBySession(f.sessionId); await decidePriceChanges([change.id], "approved"); [change] = await priceChangesRepo.listBySession(f.sessionId);
    const [item] = await priceListItemsRepo.listByPriceList(f.listId); const row = { item, product: f.own, change }; let blob: Blob | null = null;
    vi.stubGlobal("document", { createElement: () => ({ click() {}, href: "", download: "" }) }); vi.spyOn(URL, "createObjectURL").mockImplementation(v => { blob = v as Blob; return "blob:test"; }); vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    await exportCustomComparison([row], "neto.xlsx"); let workbook = new ExcelJS.Workbook(); await workbook.xlsx.load(await blob!.arrayBuffer());
    expect(workbook.worksheets[0].getCell("E3").value).toContain("neto"); expect(workbook.worksheets[0].getCell("E4").value).toBe(912);
    const detail = workbook.worksheets[1]; expect(detail.getRow(4).getCell(5).value).toBe(910); expect(detail.getRow(4).getCell(15).value).toBe(1000); expect(detail.getRow(4).getCell(19).value).toBe(1000); expect(detail.getRow(4).getCell(20).value).toBe("8.8"); expect(detail.getRow(4).getCell(21).value).toContain("Cambió"); expect(detail.getRow(4).getCell(22).value).toBe(912);
    await exportUpdatePriceList([row], "neto-simple.xlsx"); workbook = new ExcelJS.Workbook(); await workbook.xlsx.load(await blob!.arrayBuffer()); expect(workbook.worksheets[0].getCell("C1").value).toBe("Precio neto");
    const backup = await exportBackup(); await importBackup(backup); expect((await productsRepo.get(f.own.id))!.price_before_discount).toBe(1000);
  });
  it("OneSoft permite elegir antes del descuento, muestra el neto y recuerda la opción", async () => {
    vi.stubGlobal("window", { confirm: () => true, dispatchEvent: vi.fn() }); const done = vi.fn();
    await act(async () => { renderer = create(<MemoryRouter><ImportCatalogForm supplierId={supplier.id} onDone={done}/></MemoryRouter>); });
    await act(async () => { await renderer!.root.findByProps({ type: "file" }).props.onChange({ target: { files: [new File(["Código;Descripción;Precio;Desc. 1%;Moneda\nA;ARTICULO;1000;9;ARS"], "onesoft.csv")] } }); });
    act(() => renderer!.root.findByProps({ "aria-label": "Precio OneSoft y descuento" }).props.onChange({ target: { value: "before_discount" } }));
    expect(JSON.stringify(renderer!.toJSON())).toContain("910,00"); act(() => renderer!.root.findAllByProps({ type: "radio" })[1].props.onChange());
    await act(async () => { await renderer!.root.findAllByType("button").find(b => b.children.join("") === "Guardar catálogo actual")!.props.onClick(); });
    expect(done).toHaveBeenCalledOnce(); expect((await productsRepo.listBySupplier(supplier.id))[0].current_price).toBe(910); expect((await supplierColumnConfigRepo.get(supplier.id))!.catalog_discount_mode).toBe("before_discount");
  });
  it("el importador del proveedor ofrece la columna de descuento y los tres modos sin cambiar su valor por defecto", async () => {
    await act(async () => { renderer = create(<SupplierImport supplier={supplier} onApply={async () => {}}/>); });
    await act(async () => { await renderer!.root.findByProps({ type: "file" }).props.onChange({ target: { files: [new File(["Código;Descripción;Precio;Descuento;Base;Moneda\nA;ARTICULO;1000;10;Unidades;ARS"], "proveedor.csv")] } }); });
    expect(renderer!.root.findByProps({ "aria-label": "Precio proveedor y descuento" }).props.value).toBe("informative");
    act(() => renderer!.root.findByProps({ "aria-label": "Precio proveedor y descuento" }).props.onChange({ target: { value: "before_discount" } }));
    expect(JSON.stringify(renderer!.toJSON())).toContain("900,00");
  });
});
