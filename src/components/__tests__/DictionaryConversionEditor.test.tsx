import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import Editor from "../PresentationConversionEditor";
import { savePresentations } from "@/lib/savePresentations";
import type { ComparisonSession, PriceListItem, Product } from "@/types/database";
const product = { id: "own", code: "EMXS4511X100", description: "ARTICULO X100", unit: "x100", active: true, current_price: 950, currency: "ARS" } as Product;
vi.mock("@/lib/db", () => ({ productsRepo: { listBySupplier: () => Promise.resolve([product]) }, equivalencesRepo: { listForSupplier: () => Promise.resolve([]) } }));
vi.mock("@/lib/savePresentations", () => ({ savePresentations: vi.fn().mockResolvedValue(undefined) }));
let renderer: ReactTestRenderer;
afterEach(() => { act(() => renderer?.unmount()); vi.clearAllMocks(); });
describe("cantidades del diccionario en la ficha", () => {
  it("muestra 400, no el 1 de respaldo, y conserva la presentación y el porcentaje al guardar", async () => {
    const item = { id: "i", supplier_code: "ET-EMXS4511", parsed_price: 4000, supplier_currency: "ARS", price_basis: { quoted_quantity: 1 }, matched_presentations: [{ product_id: "own", supplier_quantity: 400, own_quantity: 100, source: "dictionary" }] } as PriceListItem;
    const session = { id: "s", supplier_id: "supplier" } as ComparisonSession;
    const resolved = vi.fn();
    await act(async () => { renderer = create(<Editor session={session} item={item} onResolved={resolved}/>); });
    const quantity = renderer.root.findByProps({ "aria-label": "Cantidad proveedor EMXS4511X100" });
    expect(quantity.props.value).toBe("400");
    expect(JSON.stringify(renderer.toJSON())).toContain("5.26%");
    const save = renderer.root.findAllByType("button").find(b => b.children.includes("Guardar relación y dejar precios pendientes"))!;
    await act(async () => { await save.props.onClick(); });
    expect(savePresentations).toHaveBeenCalledWith(session, item, [{ product_id: "own", supplier_quantity: 400, own_quantity: 100 }]);
    expect(resolved).toHaveBeenCalledOnce();
  });
  it("muestra las dos bases del conflicto y permite elegir antes de guardar", async () => {
    const item = { id: "i", supplier_code: "ET-EMXS4511", parsed_price: 4000, supplier_currency: "ARS", price_basis: { quoted_quantity: 1 }, matched_presentations: [{ product_id: "own", supplier_quantity: 1, own_quantity: 100, source: "dictionary", basis_conflict: { imported: 1, learned: 400 } }] } as PriceListItem;
    await act(async () => { renderer = create(<Editor session={{ supplier_id: "s" } as ComparisonSession} item={item} onResolved={() => {}}/>); });
    const warning = renderer.root.findByProps({ role: "alert" }).children.join("");
    expect(warning).toContain("Base del Excel: 1 unidades"); expect(warning).toContain("Base del diccionario: 400 unidades");
    const quantity = renderer.root.findByProps({ "aria-label": "Cantidad proveedor EMXS4511X100" });
    await act(async () => quantity.props.onChange({ target: { value: "400" } }));
    expect(JSON.stringify(renderer.toJSON())).toContain("5.26%");
  });
});
