import { getDB, newId, nowISO } from "./db";
import { beginUndoAction } from "./undoHistory";
import { comparisonStats } from "./comparisonStats";
import { presentationChange, validateQuantities } from "./presentationConversions";
import { comparePiece } from "./pieceIdentity";
import { dictionaryConversions, explicitPriceBase } from "./dictionaryConversions";
import { priceIssue } from "./pricePolicy";
import type { ApprovalRecord, ComparisonSession, FamilyEquivalence, PresentationConversion, PriceChange, PriceListItem } from "@/types/database";
export function approvalRecords(changes: PriceChange[], reason: string): ApprovalRecord[] {
  return changes.flatMap(c => [...(c.approval_history ?? []), ...(c.status === "approved" ? [{
    price: c.final_new_price ?? c.new_price, currency: c.new_currency, decided_at: c.decided_at, replaced_at: nowISO(), reason,
  }] : [])]);
}
export interface LinkRequest { itemId: string; conversions: PresentationConversion[]; exceptionReason?: string; confirmAttributeDifferences?: boolean; replaceAll?: boolean; singleProduct?: boolean; confirmPriceBase?: boolean }
function conversions(item: PriceListItem): PresentationConversion[] {
  return item.matched_presentations ?? (item.match_state === "safe" && item.matched_product_id ?
    [{ product_id: item.matched_product_id, supplier_quantity: item.price_basis?.quoted_quantity ?? 1, own_quantity: 1 }] : []);
}
/** Identidad, cantidades, memoria y resultados forman una sola operación reversible. */
export async function savePieceLinks(session: ComparisonSession, requests: LinkRequest[], family?: FamilyEquivalence): Promise<void> {
  requests = requests.map(r => ({ ...r, conversions: r.conversions.map(c => ({ ...c })) }));
  if (!requests.length) throw Error("Seleccioná al menos una pieza.");
  const requestedIds = requests.flatMap(r => r.conversions.map(c => c.product_id));
  if (!requestedIds.length || new Set(requestedIds).size !== requestedIds.length) throw Error("Cada artículo propio debe tener una sola relación activa.");
  for (const r of requests) {
    if (!r.conversions.length) throw Error("Confirmá al menos una presentación por pieza.");
    for (const c of r.conversions) validateQuantities(c.supplier_quantity, c.own_quantity);
  }
  const db = await getDB();
  const tx = db.transaction(["products", "suppliers", "equivalences", "priceListItems", "priceChanges", "comparisonSessions", "discontinuedCodes", "undoHistory"], "readwrite");
  try {
    const current = await tx.objectStore("comparisonSessions").get(session.id);
    if (!current || current.supplier_id !== session.supplier_id || current.status === "closed") throw Error("La comparación no está abierta.");
    const supplier = await tx.objectStore("suppliers").get(current.supplier_id);
    if (!supplier?.active || supplier.deleted_at) throw Error("El proveedor ya no está activo.");
    const rules = [...(supplier.family_equivalences ?? []).filter(r => r.id !== family?.id), ...(family ? [family] : [])];
    const items = await tx.objectStore("priceListItems").index("byPriceList").getAll(current.price_list_id);
    const catalog = await tx.objectStore("products").index("bySupplier").getAll(current.supplier_id);
    const products = new Map(catalog.filter(p => p.active && !p.supplier_discontinued).map(p => [p.id, p]));
    const byId = new Map(items.map(i => [i.id, i])), selected = new Set(requestedIds);
    const targets = new Map(requests.map(r => [r.itemId, r]));
    if (targets.size !== requests.length) throw Error("Reuní las presentaciones de un código proveedor en una sola ficha.");
    const dictionary = await tx.objectStore("equivalences").index("bySupplier").getAll(current.supplier_id);
    for (const request of requests) {
      const item = byId.get(request.itemId);
      if (!item || request.confirmPriceBase) continue;
      const learned = dictionaryConversions(item, dictionary, new Set(products.keys()), supplier.ignore_et_prefix === true);
      request.conversions = request.conversions.map(c => {
        const prior = learned.find(p => p.product_id === c.product_id);
        if (prior?.basis_conflict) throw Error("La base del Excel contradice el diccionario. Resolvé ambas bases en Revisar cantidades.");
        return explicitPriceBase(item) === null && prior ? prior : c;
      });
    }
    const exceptionNotes = new Map<string,string>();
    for (const r of requests) {
      const item = byId.get(r.itemId);
      if (!item?.supplier_code.trim()) throw Error("La fila del proveedor ya no está disponible.");
      if (r.singleProduct && conversions(item).some(c => !r.conversions.some(next => next.product_id === c.product_id))) throw Error("Esta fila tiene otras presentaciones confirmadas. Usá Confirmar cantidades para agregarlas sin quitar las anteriores.");
      const differences = r.conversions.flatMap(c => {
        const product = products.get(c.product_id);
        if (!product) throw Error("Los artículos deben estar activos y pertenecer al proveedor.");
        if (explicitPriceBase(item) !== null && c.supplier_quantity !== explicitPriceBase(item) && !r.confirmPriceBase) throw Error("La cantidad contradice la base del Excel. Confirmá la base elegida en Revisar cantidades.");
        const check = comparePiece(product, item, rules);
        if (family && !check.compatible) throw Error("El lote contiene atributos faltantes o incompatibles; revisá esa pieza individualmente.");
        return check.differences;
      });
      const previouslyConfirmed = !!item.measure_exception && r.conversions.every(c => conversions(item).some(old => old.product_id === c.product_id)) && differences.every(d => item.measure_exception!.differences.includes(d));
      if (differences.length && r.confirmAttributeDifferences !== true && !r.exceptionReason?.trim() && !previouslyConfirmed) throw Error("Confirmá las diferencias de medidas o especificaciones para guardar este vínculo.");
      exceptionNotes.set(item.id, r.exceptionReason?.trim() || (previouslyConfirmed ? item.measure_exception!.reason : "Diferencias de atributos confirmadas manualmente"));
    }
    const affected = items.filter(i => targets.has(i.id) || conversions(i).some(c => selected.has(c.product_id)));
    const equivalences = await tx.objectStore("equivalences").index("bySupplier").getAll(current.supplier_id);
    const affectedCodes = [...new Set([...affected.map(i => i.supplier_code), ...equivalences.filter(e => selected.has(e.product_id)).map(e => e.supplier_code)])];
    const finishUndo = await beginUndoAction(tx, family ? "Vincular familia: " + requestedIds.length + " presentaciones" : "Guardar / reemplazar vínculo de pieza",
      { sessionId: current.id, supplierId: current.supplier_id, itemIds: affected.map(i => i.id), supplierCodes: affectedCodes, includeSupplier: !!family });
    const oldChanges = await tx.objectStore("priceChanges").index("bySession").getAll(current.id);
    const now = nowISO();
    for (const e of equivalences) {
      const request = requests.find(r => byId.get(r.itemId)?.supplier_code === e.supplier_code);
      if (e.decision === "confirmed" && (selected.has(e.product_id) || request?.replaceAll)) await tx.objectStore("equivalences").delete(e.id);
    }
    for (const item of affected) {
      const request = targets.get(item.id);
      const retained = request?.replaceAll ? [] : conversions(item).filter(c => !selected.has(c.product_id));
      const next = [...retained, ...(request?.conversions.map(c => ({ product_id: c.product_id, supplier_quantity: c.supplier_quantity, own_quantity: c.own_quantity, source: "confirmed" as const })) ?? [])];
      const differences = request?.conversions.flatMap(c => comparePiece(products.get(c.product_id)!, item, rules).differences) ?? [];
      const updated: PriceListItem = { ...item, quantity_review: Object.fromEntries(Object.entries(item.quantity_review ?? {}).filter(([id]) => !selected.has(id))), comparison_error: null, matched_presentations: next.length ? next : undefined,
        matched_product_id: next[0]?.product_id ?? null, match_state: next.length ? "safe" : "not_found",
        match_level: next.length ? "equivalence" : "none", match_score: next.length ? 100 : null, review_reason: "", candidate_product_ids: undefined,
        ...(request ? { measure_exception: differences.length ? { differences: [...new Set(differences)], reason: exceptionNotes.get(item.id)!, recorded_at: now } : undefined } : {}) };
      await tx.objectStore("priceListItems").put(updated);
      for (const old of oldChanges.filter(c => c.price_list_item_id === item.id)) {
        // Presentaciones ajenas a esta operación conservan aprobación y resultado.
        if (retained.some(c => c.product_id === old.product_id)) continue;
        await tx.objectStore("priceChanges").delete(old.id);
      }
      for (const conversion of request?.conversions ?? []) {
        const old = equivalences.find(e => e.supplier_code === item.supplier_code && e.product_id === conversion.product_id);
        await tx.objectStore("equivalences").put({ id: old?.id ?? newId(), ...conversion, supplier_id: current.supplier_id,
          supplier_code: item.supplier_code, decision: "confirmed", origin: "manual", confidence: 100, created_at: old?.created_at ?? now, updated_at: now });
        const product = products.get(conversion.product_id)!;
        if (!priceIssue(updated, product)) await tx.objectStore("priceChanges").put({
          ...presentationChange(product, item.parsed_price!, conversion), status: "pending", id: newId(), created_at: now,
          comparison_session_id: current.id, price_list_item_id: item.id,
          approval_history: approvalRecords(oldChanges.filter(c => c.product_id === product.id), "Vínculo reemplazado"),
        });
      }
      if (request) for (const discontinued of await tx.objectStore("discontinuedCodes").index("bySupplierCode").getAll([current.supplier_id, item.supplier_code]))
        await tx.objectStore("discontinuedCodes").delete(discontinued.id);
    }
    if (family) await tx.objectStore("suppliers").put({ ...supplier, family_equivalences: rules, updated_at: now });
    const updatedItems = await tx.objectStore("priceListItems").index("byPriceList").getAll(current.price_list_id);
    const changes = await tx.objectStore("priceChanges").index("bySession").getAll(current.id);
    await tx.objectStore("comparisonSessions").put({ ...current, ...comparisonStats(updatedItems, changes, catalog) });
    await finishUndo(); await tx.done;
  } catch (e) { try { tx.abort(); } catch { /* ya abortada */ } await tx.done.catch(() => undefined); throw e; }
}
