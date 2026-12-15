import { getDB, newId, nowISO } from "./db";
import { dictionaryLookup } from "./dictionaryConversions";
import { presentationChange } from "./presentationConversions";
import { supplierPresentationLimits } from "./presentationReview";
import { priceIssue } from "./pricePolicy";
import { comparePiece } from "./pieceIdentity";
import { comparisonStats } from "./comparisonStats";
import { beginUndoAction } from "./undoHistory";

/** Atomic and reversible. Decisions and the dictionary itself are never rewritten. */
export async function recalculateDictionary(sessionId: string): Promise<number> {
  const db = await getDB();
  const tx = db.transaction(["suppliers", "products", "equivalences", "priceListItems", "priceChanges", "comparisonSessions", "undoHistory"], "readwrite");
  try {
    const session = await tx.objectStore("comparisonSessions").get(sessionId);
    if (!session || session.status !== "open") throw Error("La comparación no está abierta.");
    const supplier = await tx.objectStore("suppliers").get(session.supplier_id);
    if (!supplier?.active || supplier.deleted_at) throw Error("El proveedor ya no está activo.");
    const items = await tx.objectStore("priceListItems").index("byPriceList").getAll(session.price_list_id);
    const changes = await tx.objectStore("priceChanges").index("bySession").getAll(sessionId);
    const catalog = (await tx.objectStore("products").index("bySupplier").getAll(session.supplier_id)).filter(p => p.active);
    const products = new Map(catalog.map(p => [p.id, p]));
    const equivalences = await tx.objectStore("equivalences").index("bySupplier").getAll(session.supplier_id);
    const lookup = dictionaryLookup(equivalences, new Set(products.keys()), supplier.ignore_et_prefix === true);
    const finish = await beginUndoAction(tx, "Recalcular pendientes con el diccionario", { sessionId, supplierId: session.supplier_id, itemIds: items.map(i => i.id) });
    let count = 0;
    for (const original of items) {
      if (original.match_state === "discontinued") continue;
      const ownChanges = changes.filter(c => c.price_list_item_id === original.id);
      const protectedIds = new Set(ownChanges.filter(c => c.status !== "pending").map(c => c.product_id));
      const learned = lookup(original)
        .filter(c => !protectedIds.has(c.product_id) && !original.matched_presentations?.some(confirmed => confirmed.product_id === c.product_id && confirmed.source === "confirmed") && !items.some(i => i.id !== original.id &&
          (i.matched_presentations?.some(other => other.product_id === c.product_id) || (i.match_state === "safe" && i.matched_product_id === c.product_id))));
      if (!learned.length) continue;
      const ids = new Set(learned.map(c => c.product_id));
      const previous = original.matched_presentations ?? (original.matched_product_id ? [{ product_id: original.matched_product_id, supplier_quantity: original.price_basis?.quoted_quantity ?? 1, own_quantity: 1 }] : []);
      const retained = previous.filter(c => !ids.has(c.product_id));
      const item = { ...original, matched_presentations: [...retained, ...learned],
        matched_product_id: retained[0]?.product_id ?? learned[0].product_id,
        presentation_limits: original.presentation_limits ?? supplierPresentationLimits(supplier) };
      const differences = item.matched_presentations.flatMap(c => products.has(c.product_id) ? comparePiece(products.get(c.product_id)!, item, supplier.family_equivalences).differences : [])
        .filter(d => !item.measure_exception?.differences.includes(d));
      // A row with a prior decision retains its identity and metadata.
      if (protectedIds.size && differences.length) continue;
      if (!protectedIds.size) {
        item.match_state = differences.length ? "review" : "safe";
        item.match_level = "equivalence"; item.match_score = 100;
        item.review_reason = differences.length ? "Diferencias de identidad: " + [...new Set(differences)].join("; ") : "";
      }
      await tx.objectStore("priceListItems").put(item);
      for (const c of learned) {
        const product = products.get(c.product_id)!;
        const old = ownChanges.find(change => change.product_id === c.product_id);
        if (priceIssue(item, product)) continue;
        const updated = presentationChange({ ...product, current_price: old?.old_price ?? product.current_price }, item.parsed_price!, c);
        await tx.objectStore("priceChanges").put({ ...old, ...updated, status: "pending",
          id: old?.id ?? newId(), created_at: old?.created_at ?? nowISO(),
          comparison_session_id: sessionId, price_list_item_id: item.id });
        count++;
      }
    }
    const updatedItems = await tx.objectStore("priceListItems").index("byPriceList").getAll(session.price_list_id);
    const updatedChanges = await tx.objectStore("priceChanges").index("bySession").getAll(sessionId);
    await tx.objectStore("comparisonSessions").put({ ...session, ...comparisonStats(updatedItems, updatedChanges, catalog) });
    await finish(); await tx.done; return count;
  } catch (error) { try { tx.abort(); } catch { /* Already aborted. */ } await tx.done.catch(() => undefined); throw error; }
}
