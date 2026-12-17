import { getDB, nowISO } from "./db";
import { beginUndoAction } from "./undoHistory";
import { comparisonStats } from "./comparisonStats";
import type { ComparisonSession, PriceListItem } from "@/types/database";

/** Remembers availability of MY presentations in this supplier's catalog, without deleting products or learned links. */
export async function setCatalogDiscontinued(session: ComparisonSession, productIds: string[], discontinued: boolean): Promise<void> {
  const ids = new Set(productIds);
  if (!ids.size) throw Error("Elegí al menos un artículo propio.");
  const db = await getDB();
  const tx = db.transaction(["products", "suppliers", "priceListItems", "priceChanges", "comparisonSessions", "undoHistory"], "readwrite");
  try {
    const current = await tx.objectStore("comparisonSessions").get(session.id);
    if (!current || current.supplier_id !== session.supplier_id || current.status !== "open") throw Error("La comparación no está abierta.");
    const supplier = await tx.objectStore("suppliers").get(current.supplier_id);
    if (!supplier?.active || supplier.deleted_at) throw Error("El proveedor ya no está activo.");
    const catalog = await tx.objectStore("products").index("bySupplier").getAll(current.supplier_id);
    const selected = catalog.filter(p => ids.has(p.id));
    if (selected.length !== ids.size || selected.some(p => !p.active)) throw Error("Los artículos deben estar activos y pertenecer a este proveedor.");
    if (selected.every(p => !!p.supplier_discontinued === discontinued)) { await tx.done; return; }
    const items = await tx.objectStore("priceListItems").index("byPriceList").getAll(current.price_list_id);
    const changes = await tx.objectStore("priceChanges").index("bySession").getAll(current.id);
    const affected = discontinued ? items.filter(i => ids.has(i.matched_product_id ?? "") || i.matched_presentations?.some(c => ids.has(c.product_id)) || i.candidate_product_ids?.some(id => ids.has(id))) : [];
    const affectedIds = [...new Set([...affected.map(i => i.id), ...changes.filter(c => discontinued && ids.has(c.product_id)).map(c => c.price_list_item_id)])];
    const finish = await beginUndoAction(tx, discontinued ? "Marcar mis artículos discontinuados" : "Reactivar mis artículos", { sessionId: current.id, supplierId: current.supplier_id, itemIds: affectedIds, productIds: [...ids] });
    const now = nowISO();
    const updatedCatalog = catalog.map(p => ids.has(p.id) ? { ...p, supplier_discontinued: discontinued, updated_at: now } : p);
    for (const p of updatedCatalog.filter(p => ids.has(p.id))) await tx.objectStore("products").put(p);
    for (const item of affected) {
      const hadLink = ids.has(item.matched_product_id ?? "") || item.matched_presentations?.some(c => ids.has(c.product_id));
      const retained = item.matched_presentations?.filter(c => !ids.has(c.product_id));
      const primary = retained?.[0]?.product_id ?? (ids.has(item.matched_product_id ?? "") ? null : item.matched_product_id);
      const updated: PriceListItem = { ...item,
        matched_presentations: retained?.length ? retained : undefined,
        matched_product_id: primary,
        candidate_product_ids: item.candidate_product_ids?.filter(id => !ids.has(id)),
        quantity_review: Object.fromEntries(Object.entries(item.quantity_review ?? {}).filter(([id]) => !ids.has(id))),
        ...(hadLink && !primary ? { match_state: "not_found" as const, match_level: "none" as const, match_score: null, review_reason: "Artículo propio marcado discontinuado / no disponible para este proveedor." } : {}),
      };
      await tx.objectStore("priceListItems").put(updated);
    }
    for (const change of changes) if (discontinued && ids.has(change.product_id)) await tx.objectStore("priceChanges").delete(change.id);
    const snapshot = (current.catalog_snapshot ?? catalog).map(p => ids.has(p.id) ? { ...p, supplier_discontinued: discontinued } : p);
    if (!discontinued) for (const p of updatedCatalog.filter(p => ids.has(p.id))) if (!snapshot.some(old => old.id === p.id)) snapshot.push(p);
    const source = await tx.objectStore("priceListItems").index("byPriceList").getAll(current.price_list_id);
    const prices = await tx.objectStore("priceChanges").index("bySession").getAll(current.id);
    await tx.objectStore("comparisonSessions").put({ ...current, catalog_snapshot: snapshot, catalog_candidates: Object.fromEntries(Object.entries(current.catalog_candidates ?? {}).filter(([id]) => !discontinued || !ids.has(id))), ...comparisonStats(source, prices, updatedCatalog) });
    await finish(); await tx.done;
  } catch (e) { try { tx.abort(); } catch { /* already aborted */ } await tx.done.catch(() => undefined); throw e; }
}
