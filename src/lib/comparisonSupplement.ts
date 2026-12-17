import { resolveDictionaryBase } from "./dictionaryConversions";
import { getDB, newId, nowISO } from "./db";
import { acceptedImportRows, importFingerprint, importReport, type ImportRow } from "./supplierImport";
import { comparisonStats } from "./comparisonStats";
import { presentationChange } from "./presentationConversions";
import { priceIssue } from "./pricePolicy";
import { approvalRecords } from "./pieceLinks";
import { beginUndoAction } from "./undoHistory";
import type { ComparisonSession, PriceListItem } from "@/types/database";
/** Relee y guarda dentro de la transacción: repetir el mismo complemento es inocuo. */
export async function applyComparisonSupplement(session: ComparisonSession, fileName: string, preview: ImportRow[]): Promise<{ added: number; changed: number; identical: number }> {
  const accepted = acceptedImportRows(preview);
  if (!accepted.length) throw Error("No hay filas válidas para agregar.");
  if (new Set(accepted.map(r => r.code)).size !== accepted.length) throw Error("Resolvé los códigos repetidos antes de guardar.");
  const db = await getDB();
  const tx = db.transaction(["products", "suppliers", "priceLists", "priceListItems", "priceChanges", "comparisonSessions", "equivalences", "discontinuedCodes", "undoHistory"], "readwrite");
  try {
    const current = await tx.objectStore("comparisonSessions").get(session.id);
    if (!current || current.status === "closed" || current.supplier_id !== session.supplier_id) throw Error("La comparación no está abierta.");
    const supplier = await tx.objectStore("suppliers").get(current.supplier_id);
    if (!supplier?.active || supplier.deleted_at) throw Error("El proveedor ya no está activo.");
    const list = await tx.objectStore("priceLists").get(current.price_list_id);
    if (!list) throw Error("La lista ya no existe.");
    const items = await tx.objectStore("priceListItems").index("byPriceList").getAll(current.price_list_id);
    const changes = await tx.objectStore("priceChanges").index("bySession").getAll(current.id);
    const catalog = await tx.objectStore("products").index("bySupplier").getAll(current.supplier_id);
    const products = new Map(catalog.filter(p => p.active && !p.supplier_discontinued).map(p => [p.id, p]));
    const staged: { old?: PriceListItem; item: PriceListItem }[] = [];
    let added = 0, changed = 0, identical = 0;
    for (const row of accepted) {
      const previous = items.filter(i => i.supplier_code === row.code);
      if (previous.length > 1) throw Error("El código " + row.code + " está repetido en la comparación anterior. Revisá esas filas antes de reemplazarlo.");
      const old = previous[0];
      if (old && importFingerprint(old) === importFingerprint(row.item!)) { identical++; continue; }
      const source = row.item!;
      const item: PriceListItem = old ? { ...old, ...source, id: old.id, price_list_id: current.price_list_id, created_at: old.created_at,
        matched_product_id: old.matched_product_id, matched_presentations: old.matched_presentations ? resolveDictionaryBase(source, old.matched_presentations) : undefined,
        match_state: old.match_state, match_level: old.match_level, match_score: old.match_score,
        measure_exception: old.measure_exception, candidate_product_ids: old.candidate_product_ids, presentation_limits: old.presentation_limits,
        review_reason: old.review_reason, comparison_error: null,
      } : { ...source, id: newId(), price_list_id: current.price_list_id };
      // Un cambio de identidad exige volver a identificar; nunca heredar una aprobación.
      if (old && (old.supplier_description !== item.supplier_description || old.supplier_brand !== item.supplier_brand)) {
        item.match_state = "review"; item.review_reason = "El complemento cambió la descripción o la marca. Confirmá de nuevo la identidad.";
        item.matched_presentations = undefined; item.matched_product_id = null; item.measure_exception = undefined;
      }
      staged.push({ old, item }); old ? changed++ : added++;
    }
    if (!staged.length) { await tx.done; return { added, changed, identical }; }
    const finishUndo = await beginUndoAction(tx, "Agregar complemento: " + fileName, { sessionId: current.id, supplierId: current.supplier_id,
      itemIds: staged.map(r => r.item.id), supplierCodes: staged.map(r => r.item.supplier_code), priceListIds: [list.id] });
    for (const { old, item } of staged) {
      await tx.objectStore("priceListItems").put(item);
      const prior = changes.filter(c => c.price_list_item_id === old?.id);
      for (const c of prior) await tx.objectStore("priceChanges").delete(c.id);
      const conversions = item.matched_presentations ?? (item.match_state === "safe" && item.matched_product_id ? [{
        product_id: item.matched_product_id, supplier_quantity: item.price_basis?.quoted_quantity ?? 1, own_quantity: 1,
      }] : []);
      for (const conversion of conversions) {
        const product = products.get(conversion.product_id);
        if (product && !priceIssue(item, product)) await tx.objectStore("priceChanges").put({
          ...presentationChange(product, item.parsed_price!, conversion), id: newId(), created_at: nowISO(),
          comparison_session_id: current.id, price_list_item_id: item.id, status: "pending",
          approval_history: approvalRecords(prior.filter(c => c.product_id === product.id), "Nuevo importe en complemento"),
        });
      }
    }
    await tx.objectStore("priceLists").put({ ...list, row_count: items.length + added,
      import_report: [...(list.import_report ?? []), ...importReport(preview)],
      supplements: [...(list.supplements ?? []), { file_name: fileName, applied_at: nowISO(), added, changed, previous_approvals: changes.filter(c => c.status === "approved" && staged.some(r => r.old?.id === c.price_list_item_id)).map(c => ({ product_id: c.product_id, supplier_code: items.find(i => i.id === c.price_list_item_id)!.supplier_code, price: c.final_new_price ?? c.new_price, currency: c.new_currency, decided_at: c.decided_at })) }] });
    const updatedItems = await tx.objectStore("priceListItems").index("byPriceList").getAll(list.id);
    const updatedChanges = await tx.objectStore("priceChanges").index("bySession").getAll(current.id);
    await tx.objectStore("comparisonSessions").put({ ...current, ...comparisonStats(updatedItems, updatedChanges, catalog) });
    await finishUndo(); await tx.done; return { added, changed, identical };
  } catch (e) { try { tx.abort(); } catch { /* ya abortada */ } await tx.done.catch(() => undefined); throw e; }
}
