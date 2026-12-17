import { getDB, newId, nowISO } from "./db";
import { dictionaryLookup } from "./dictionaryConversions";
import { automaticPresentationConversion, missingQuantityReason } from "./automaticQuantities";
import { presentationChange } from "./presentationConversions";
import { supplierPresentationLimits } from "./presentationReview";
import { priceIssue } from "./pricePolicy";
import { comparePiece } from "./pieceIdentity";
import { comparisonStats } from "./comparisonStats";
import { resultStatus } from "./resultFilters";
import { beginUndoAction } from "./undoHistory";
import type { PresentationConversion, PriceChange, PriceListItem, Product } from "@/types/database";
export interface ClearCasesSummary { resolved: number; requiresReview: number; ready: number; unchanged: number; recalculated: number }
function statuses(items: PriceListItem[], changes: PriceChange[], products: Map<string, Product>) {
  const byPair = new Map(changes.map(c => [`${c.price_list_item_id}::${c.product_id}`, c]));
  return new Map(items.flatMap(item => (item.matched_presentations?.length ? item.matched_presentations.map(c => c.product_id) : [item.matched_product_id]).map(id => [
    `${item.id}::${id}`, resultStatus({ item, product: id ? products.get(id) ?? null : null, change: byPair.get(`${item.id}::${id}`) ?? null }),
  ] as const)));
}
/** Same quantity rules as a new comparison; atomic, reversible, no price approval. */
export async function resolveClearCases(sessionId: string): Promise<ClearCasesSummary> {
  const db = await getDB();
  const tx = db.transaction(["suppliers", "products", "equivalences", "priceListItems", "priceChanges", "comparisonSessions", "undoHistory"], "readwrite");
  try {
    const session = await tx.objectStore("comparisonSessions").get(sessionId);
    if (!session || session.status !== "open") throw Error("La comparación no está abierta.");
    const supplier = await tx.objectStore("suppliers").get(session.supplier_id);
    if (!supplier?.active || supplier.deleted_at) throw Error("El proveedor ya no está activo.");
    const items = await tx.objectStore("priceListItems").index("byPriceList").getAll(session.price_list_id);
    const changes = await tx.objectStore("priceChanges").index("bySession").getAll(sessionId);
    const catalog = (await tx.objectStore("products").index("bySupplier").getAll(session.supplier_id)).filter(p => p.active && !p.supplier_discontinued);
    const products = new Map(catalog.map(p => [p.id, p]));
    const before = statuses(items, changes, products);
    const equivalences = await tx.objectStore("equivalences").index("bySupplier").getAll(session.supplier_id);
    const lookup = dictionaryLookup(equivalences, new Set(products.keys()), supplier.ignore_et_prefix === true);
    const owners = new Map<string, Set<string>>();
    for (const item of items) for (const id of item.matched_presentations?.map(c => c.product_id) ?? (item.match_state === "safe" && item.matched_product_id ? [item.matched_product_id] : [])) {
      const group = owners.get(id) ?? new Set<string>(); group.add(item.id); owners.set(id, group);
    }
    const finish = await beginUndoAction(tx, "Resolver casos claros", { sessionId, supplierId: session.supplier_id, itemIds: items.map(i => i.id) });
    let recalculated = 0;
    for (const original of items) {
      if (original.match_state === "discontinued") continue;
      const ownChanges = changes.filter(c => c.price_list_item_id === original.id);
      const protectedIds = new Set(ownChanges.filter(c => c.status !== "pending").map(c => c.product_id));
      let learned: PresentationConversion[] = [], dictionaryError = "";
      try { learned = lookup(original); } catch (e) { dictionaryError = e instanceof Error ? e.message : "Revisá las cantidades contradictorias del diccionario."; }
      const existing = original.matched_presentations ?? [];
      const targetIds = new Set([...learned.map(c => c.product_id), ...existing.map(c => c.product_id), ...(original.matched_product_id ? [original.matched_product_id] : [])]);
      const quantityReview = { ...original.quantity_review };
      const resolved: PresentationConversion[] = [];
      const item: PriceListItem = { ...original, review_policy: "exceptions_30", presentation_limits: original.presentation_limits ?? supplierPresentationLimits(supplier) };
      // Re-evaluate old attribute warnings for an identity already established by code.
      // A corrected abbreviation must not require importing or identifying the item again.
      const linkedProduct = item.matched_product_id ? products.get(item.matched_product_id) : undefined;
      if (!learned.length && item.match_state === "review" && linkedProduct &&
          ["exact_code", "normalized_code", "code_prefix"].includes(item.match_level ?? "") &&
          item.review_reason?.startsWith("Diferencias de identidad:") &&
          !comparePiece(linkedProduct, item, supplier.family_equivalences).differences.length) {
        item.match_state = "safe"; item.review_reason = "";
      }
      for (const id of targetIds) {
        const current = existing.find(c => c.product_id === id), product = products.get(id);
        if (protectedIds.has(id) || current?.source === "confirmed") { if (current) resolved.push(current); continue; }
        if (!product) continue;
        const otherOwner = [...(owners.get(id) ?? [])].some(owner => owner !== item.id);
        if (otherOwner) { quantityReview[id] = "Este artículo tiene otro vínculo activo; elegí qué fila del proveedor corresponde."; if (current) resolved.push(current); continue; }
        if (dictionaryError) { quantityReview[id] = dictionaryError; if (current) resolved.push(current); continue; }
        const memory = learned.find(c => c.product_id === id);
        const comparisonProduct = { ...product, current_price: ownChanges.find(c => c.product_id === id)?.old_price ?? product.current_price };
        const conversion = memory ?? (current && !["automatic_unit", "automatic_quantity", "automatic_code_price"].includes(current.source ?? "") ? current : automaticPresentationConversion(item, comparisonProduct));
        if (conversion) {
          resolved.push(conversion); delete quantityReview[id];
          const group = owners.get(id) ?? new Set<string>(); group.add(item.id); owners.set(id, group);
        } else quantityReview[id] = missingQuantityReason(item, comparisonProduct);
      }
      if (!targetIds.size) continue;
      // Retain an older decided result even when its conversion predates snapshots.
      if (original.matched_product_id && protectedIds.has(original.matched_product_id) && !resolved.some(c => c.product_id === original.matched_product_id)) {
        resolved.unshift({ product_id: original.matched_product_id, supplier_quantity: original.price_basis?.quoted_quantity ?? 1, own_quantity: 1 });
      }
      item.quantity_review = Object.keys(quantityReview).length ? quantityReview : undefined;
      item.matched_presentations = resolved.length ? resolved : undefined;
      item.matched_product_id = resolved[0]?.product_id ?? original.matched_product_id;
      if (learned.length && !resolved.length && !original.matched_product_id) {
        item.match_state = "review";
        item.review_reason = Object.values(quantityReview)[0] || "Falta elegir qué vínculo del diccionario corresponde.";
        item.candidate_product_ids = learned.map(c => c.product_id);
      } else if (learned.length && !protectedIds.size) {
        const differences = resolved.flatMap(c => products.has(c.product_id) ? comparePiece(products.get(c.product_id)!, item, supplier.family_equivalences).differences : []).filter(d => !item.measure_exception?.differences.includes(d));
        item.match_state = differences.length ? "review" : "safe";
        item.match_level = "equivalence"; item.match_score = 100;
        item.review_reason = differences.length ? "Diferencias de identidad: " + [...new Set(differences)].join("; ") : "";
      }
      if (item.match_state === "presentation_diff" && ["exact_code", "normalized_code", "equivalence", "code_prefix"].includes(item.match_level ?? "") && resolved.length && !Object.keys(quantityReview).length && resolved.every(c => !c.basis_conflict) && !priceIssue(item, products.get(resolved[0].product_id) ?? null)) {
        item.match_state = "safe"; item.review_reason = "";
      }
      // Do not rewrite rows consisting exclusively of prior decisions or manual confirmations.
      const eligible = [...targetIds].some(id => !protectedIds.has(id) && existing.find(c => c.product_id === id)?.source !== "confirmed");
      if (!eligible) continue;
      await tx.objectStore("priceListItems").put(item);
      for (const c of resolved) {
        if (protectedIds.has(c.product_id) || existing.find(old => old.product_id === c.product_id)?.source === "confirmed") continue;
        const product = products.get(c.product_id), old = ownChanges.find(change => change.product_id === c.product_id);
        if (!product || item.quantity_review?.[c.product_id] || priceIssue(item, product)) continue;
        const updated = presentationChange({ ...product, current_price: old?.old_price ?? product.current_price }, item.parsed_price!, c);
        await tx.objectStore("priceChanges").put({ ...old, ...updated, status: "pending", id: old?.id ?? newId(), created_at: old?.created_at ?? nowISO(), comparison_session_id: sessionId, price_list_item_id: item.id });
        recalculated++;
      }
    }
    const updatedItems = await tx.objectStore("priceListItems").index("byPriceList").getAll(session.price_list_id);
    const updatedChanges = await tx.objectStore("priceChanges").index("bySession").getAll(sessionId);
    const after = statuses(updatedItems, updatedChanges, products);
    const review = (status: string) => ["identification", "presentations", "price"].includes(status);
    const resolved = [...after].filter(([key, status]) => ["pending", "unchanged"].includes(status) && !["pending", "unchanged"].includes(before.get(key) ?? "outside")).length;
    await tx.objectStore("comparisonSessions").put({ ...session, ...comparisonStats(updatedItems, updatedChanges, catalog) });
    await finish(); await tx.done;
    return { resolved, requiresReview: [...after.values()].filter(review).length, ready: [...after.values()].filter(s => s === "pending").length, unchanged: [...after.values()].filter(s => s === "unchanged").length, recalculated };
  } catch (error) { try { tx.abort(); } catch { /* Already aborted. */ } await tx.done.catch(() => undefined); throw error; }
}
/** Compatibility for callers of the previous dictionary-only action. */
export async function recalculateDictionary(sessionId: string): Promise<number> { return (await resolveClearCases(sessionId)).recalculated; }
