import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, describe, expect, it } from "vitest";
import SupplierCandidatePrice from "../SupplierCandidatePrice";
import type { PriceListItem } from "@/types/database";
let renderer: ReactTestRenderer;
afterEach(() => { act(() => renderer?.unmount()); });
function render(item: Partial<PriceListItem> = {}) {
  act(() => { renderer = create(<SupplierCandidatePrice item={{ supplier_code: "SKU", parsed_price: 100, raw_price: "100", parse_error: null, supplier_currency: "USD", ...item } as PriceListItem}/>); });
  return JSON.stringify(renderer.toJSON());
}
describe("precio del proveedor visible sin cantidades", () => {
  it("muestra el importe antes de cualquier conversión, sin exigir cantidades", () => {
    expect(render()).toContain("USD 100,00");
    expect(render()).toContain("antes de convertir");
  });
  it("conserva la moneda del proveedor aunque sea distinta a la propia", () => {
    expect(render({ supplier_currency: "ARS", parsed_price: 1234.56 })).toContain("ARS 1.234,56");
  });
  it("muestra el valor y avisa la moneda desconocida sin inventarla", () => {
    const value = render({ supplier_currency: null, parsed_price: 123.45 });
    expect(value).toContain("123,45"); expect(value).toContain("Moneda por confirmar");
    expect(value).not.toContain("USD"); expect(value).not.toContain("ARS");
  });
  it("muestra el original y la causa cuando el importe no se pudo interpretar", () => {
    const value = render({ parsed_price: null, raw_price: "1.2.3", parse_error: "Separadores inválidos" });
    expect(value).toContain("1.2.3"); expect(value).toContain("Separadores inválidos");
  });
  it("distingue el neto aplicado de la lista original", () => {
    const value = render({ parsed_price: 90, discount_applied: true, discount: "10%", price_basis: { mode: "unit", quoted_quantity: 1, quantity_source: "unknown", original_base: "", original_amount: 100, unit_price: 90, packaging_quantity: null } });
    expect(value).toContain("Precio neto proveedor"); expect(value).toContain("USD 90,00"); expect(value).toContain("USD 100,00");
  });
});
