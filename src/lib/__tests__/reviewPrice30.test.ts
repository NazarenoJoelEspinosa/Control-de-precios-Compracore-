import { describe, expect, it } from "vitest";
import { presentationReviewReason } from "../presentationReview";
import { resultStatus } from "../resultFilters";
import type { PriceListItem, Product, PriceChange } from "@/types/database";
const product = { id: "p", code: "SKU", description: "ARTICULO", unit: "U", currency: "ARS", current_price: 100 } as Product;
function row(price: number, supplier = 1, own = 1, source: "automatic_quantity" | "dictionary" | "confirmed" = "automatic_quantity") {
  const item = { id: "i", supplier_code: "SKU", supplier_description: "ARTICULO", supplier_unit: "", supplier_currency: "ARS", parsed_price: price * supplier / own, parse_error: null, matched_product_id: "p", match_state: "safe", match_level: "exact_code", review_policy: "exceptions_30", matched_presentations: [{ product_id: "p", supplier_quantity: supplier, own_quantity: own, source }], presentation_limits: { increase: 100, decrease: 50 } } as PriceListItem;
  const change = { id: "c", old_price: 100, new_price: price, final_new_price: null, diff_absolute: price - 100, status: "pending" } as PriceChange;
  return { item, product, change };
}
describe("revisar por precio convertido y cantidades pendientes", () => {
  it.each([70, 70.01, 100, 129.99, 130])("misma cantidad: %s queda lista o sin cambios, incluido exactamente 30%", price => {
    expect(presentationReviewReason(row(price).item, product, row(price).change)).toBeNull();
    expect(resultStatus(row(price))).toBe(price === 100 ? "unchanged" : "pending");
  });
  it.each([69.99, 130.01])("más de 30%%: %s exige revisar", price => {
    expect(resultStatus(row(price))).toBe("presentations");
    expect(presentationReviewReason(row(price).item, product, row(price).change)).toContain("Diferencia grande");
  });
  it("cantidades distintas sin confirmar exigen revisar aunque la variación sea cero", () => {
    const r = row(100, 1000, 100);
    expect(resultStatus(r)).toBe("presentations");
    expect(presentationReviewReason(r.item, product, r.change)).toContain("proveedor 1000 → mi presentación 100");
  });
  it("reutiliza 400 → 100 del diccionario sin volver a preguntar cantidades", () => {
    const r = row(120, 400, 100, "dictionary");
    expect(resultStatus(r)).toBe("pending");
    expect(presentationReviewReason(r.item, product, r.change)).toBeNull();
  });
  it("el diccionario resuelve las cantidades pero una variación mayor a 30% se revisa", () => {
    const r = row(140, 400, 100, "dictionary");
    expect(resultStatus(r)).toBe("presentations");
    expect(presentationReviewReason(r.item, product, r.change)).toContain("+40%");
  });
  it("se compara después de convertir, nunca contra el precio de la caja", () => {
    const r = row(110, 400, 100, "dictionary"); // Precio proveedor 440, precio comparable 110.
    expect(r.item.parsed_price).toBe(440);
    expect(resultStatus(r)).toBe("pending");
  });
  it("confirmar manualmente permite aprobar y una aprobación previa se conserva", () => {
    expect(resultStatus(row(140, 400, 100, "confirmed"))).toBe("pending");
    const approved = row(140, 400, 100, "dictionary");
    approved.change.status = "approved";
    expect(resultStatus(approved)).toBe("approved");
  });
  it("comparaciones antiguas conservan sus límites hasta recalcular pendientes", () => {
    const r = row(140); delete r.item.review_policy;
    expect(resultStatus(r)).toBe("pending");
  });
});
