import "fake-indexeddb/auto";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CatalogIdentificationReview from "../CatalogIdentificationReview";
import { getDB, suppliersRepo, productsRepo, priceListsRepo, comparisonSessionsRepo, priceChangesRepo } from "@/lib/db";
import { runMatchingForPriceList } from "@/lib/runMatching";
import type { PriceListItem, Product, ComparisonSession } from "@/types/database";

let renderer: ReactTestRenderer | undefined;
beforeEach(async () => {
  const db = await getDB(); for (const name of db.objectStoreNames) await db.clear(name);
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) });
});
afterEach(() => { if (renderer) act(() => renderer!.unmount()); renderer = undefined; vi.unstubAllGlobals(); });
async function fixture(description = "JUEGO DESTOR.AISLADO 6P LUSQTOFF", incoming = "(6)JUEGO DE 6 DESTORNILLADORES A") {
  const supplier = await suppliersRepo.create({ name: "Herramientas", code: "", email: "", phone: "", active: true, default_currency: "USD", price_includes_vat: false, vat_rate: 21, notes: "" });
  const product = await productsRepo.upsertByCode(supplier.id, { code: "L6962", description, unit: "", brand: "", currency: "USD", current_price: 15, active: true });
  const list = await priceListsRepo.create({ supplier_id: supplier.id, file_name: "lista", row_count: 1, status: "mapped", column_mapping: null });
  const item: PriceListItem = { id: "row", price_list_id: list.id, supplier_code: "L6962", supplier_description: incoming, supplier_unit: "", supplier_brand: "", supplier_currency: "USD", raw_price: "15", parsed_price: 15, parse_error: null, raw_data: {}, match_state: "safe", match_level: "exact_code", match_score: 100, matched_product_id: product.id, created_at: "", price_basis: { mode: "unit", quoted_quantity: 1, quantity_source: "unknown", original_base: "", original_amount: 15, unit_price: 15, packaging_quantity: null } };
  const db = await getDB(); await db.put("priceListItems", item);
  const id = await runMatchingForPriceList(list.id, supplier.id);
  // Reproduce an open comparison saved before automatic quantity recognition.
  await db.put("priceListItems", { ...item, quantity_review: { [product.id]: "Mi presentación: Presentación indicada sin una cantidad inequívoca." } });
  const session = (await comparisonSessionsRepo.get(id))!;
  return { db, product, item: (await db.get("priceListItems", item.id))!, session };
}
async function mount(session: ComparisonSession, product: Product, item: PriceListItem, refresh = vi.fn().mockResolvedValue(undefined)) {
  await act(async () => { renderer = create(<CatalogIdentificationReview session={session} products={[product]} items={[item]} equivalences={[]} discontinued={[]} onRefresh={refresh} onClose={() => {}} />); });
}
function button(text: string) { return renderer!.root.findAllByType("button").find(n => n.children.join("") === text)!; }
function number(label: string) { return renderer!.root.findByProps({ "aria-label": label }); }
describe("retomar vínculos conocidos", () => {
  it("abre el vínculo actual y resuelve 6P frente a juego de 6 sin pedir identificar ni confirmar otra vez", async () => {
    const f = await fixture(); await mount(f.session, f.product, f.item);
    expect(number("Base del precio proveedor").props.value).toBe("1");
    expect(number("Cantidad propia L6962").props.value).toBe("1");
    expect(button("Guardar vínculo y seguir").props.disabled).toBe(false);
    expect(button("Confirmar cantidades")).toBeUndefined();
    expect(JSON.stringify(renderer!.toJSON())).not.toContain("Falta verificar: Tipo de pieza");
  });
  it("resolver desde la revisión actualiza pendientes sin aprobar ni duplicar resultados", async () => {
    const f = await fixture();
    const refresh = vi.fn(async () => {
      const item = (await f.db.get("priceListItems", f.item.id))!;
      renderer!.update(<CatalogIdentificationReview session={f.session} products={[f.product]} items={[item]} equivalences={[]} discontinued={[]} onRefresh={refresh} onClose={() => {}} />);
    });
    await mount(f.session, f.product, f.item, refresh);
    await act(async () => { await button("Resolver casos claros").props.onClick(); });
    expect(refresh).toHaveBeenCalledOnce();
    expect(JSON.stringify(renderer!.toJSON())).toContain("1 resueltos");
    expect(JSON.stringify(renderer!.toJSON())).toContain("No quedan piezas en este filtro");
    const changes = await priceChangesRepo.listBySession(f.session.id);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ new_price: 15, status: "pending" });
    await act(async () => { await button("Resolver casos claros").props.onClick(); });
    expect(await priceChangesRepo.listBySession(f.session.id)).toEqual(changes);
  });
  it("si falta una cantidad abre el vínculo pero deja el dato vacío y el motivo visible", async () => {
    const f = await fixture("ARTICULO X100", "ARTICULO"); await mount(f.session, f.product, { ...f.item, parsed_price: 30, raw_price: "30" });
    expect(number("Base del precio proveedor").props.value).toBe("");
    expect(number("Cantidad propia L6962").props.value).toBe("100");
    expect(button("Guardar vínculo y seguir").props.disabled).toBe(true);
    expect(JSON.stringify(renderer!.toJSON())).toContain("Falta confirmar cuántas unidades cubre el precio del proveedor");
  });
  it("no elige un candidato cuando la identidad no está confirmada", async () => {
    const f = await fixture(); await mount(f.session, f.product, { ...f.item, match_state: "review" });
    expect(renderer!.root.findAllByProps({ "aria-label": "Base del precio proveedor" })).toHaveLength(0);
    expect(JSON.stringify(renderer!.toJSON())).toContain("Elegí un candidato");
  });
});

describe("precio de candidatos y disponibilidad del artículo propio", () => {
  it("muestra el precio proveedor aun sin identidad ni cantidades confirmadas", async () => {
    const f = await fixture("ARTICULO X100", "ARTICULO");
    await mount(f.session, f.product, { ...f.item, match_state: "review", parsed_price: 30, raw_price: "30" });
    const value = JSON.stringify(renderer!.toJSON());
    expect(value).toContain("Precio proveedor"); expect(value).toContain("USD 30,00");
    expect(value).toContain("Confirmá las cantidades para ver el porcentaje");
    expect(value).not.toContain("19.900");
  });
  it("discontinúa mi artículo, lo saca de pendientes y permite reactivarlo desde el filtro", async () => {
    const f = await fixture();
    const refresh = vi.fn(async () => {
      const products = await f.db.getAllFromIndex("products", "bySupplier", f.session.supplier_id);
      const items = await f.db.getAllFromIndex("priceListItems", "byPriceList", f.session.price_list_id);
      renderer!.update(<CatalogIdentificationReview session={f.session} products={products} items={items} equivalences={[]} discontinued={[]} onRefresh={refresh} onClose={() => {}}/>);
    });
    await mount(f.session, f.product, f.item, refresh);
    await act(async () => { await button("Discontinuado / no disponible").props.onClick(); });
    expect((await f.db.get("products", f.product.id))!.supplier_discontinued).toBe(true);
    expect(JSON.stringify(renderer!.toJSON())).toContain("No quedan piezas en este filtro");
    await act(async () => { renderer!.root.findByProps({ "aria-label": "Estado de las piezas" }).props.onChange({ target: { value: "discontinued" } }); });
    expect(button("Reactivar artículo")).toBeDefined();
    expect(renderer!.root.findByProps({ "aria-label": "Buscar proveedor por código o descripción" }).props.disabled).toBe(true);
    await act(async () => { await button("Reactivar artículo").props.onClick(); });
    expect((await f.db.get("products", f.product.id))!.supplier_discontinued).toBe(false);
    await act(async () => { renderer!.root.findByProps({ "aria-label": "Estado de las piezas" }).props.onChange({ target: { value: "pending" } }); });
    expect(button("Discontinuado / no disponible")).toBeDefined();
  });
  it("si la comparación se cerró en otra pestaña muestra el error sin avanzar ni cambiar disponibilidad", async () => {
    const f = await fixture(); const refresh = vi.fn().mockResolvedValue(undefined);
    await mount(f.session, f.product, f.item, refresh);
    await f.db.put("comparisonSessions", { ...f.session, status: "closed" });
    await act(async () => { await button("Discontinuado / no disponible").props.onClick(); });
    expect((await f.db.get("products", f.product.id))!.supplier_discontinued).toBeUndefined();
    expect(renderer!.root.findByProps({ role: "alert" }).children.join("")).toContain("no está abierta");
    expect(refresh).not.toHaveBeenCalled();
    expect(button("Discontinuado / no disponible")).toBeDefined();
  });
});
