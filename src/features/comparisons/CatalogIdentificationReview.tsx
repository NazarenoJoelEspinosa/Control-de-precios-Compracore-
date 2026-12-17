import { setCatalogDiscontinued } from "@/lib/catalogAvailability";
import SupplierCandidatePrice from "@/components/SupplierCandidatePrice";
import { automaticPresentationConversion, missingQuantityReason } from "@/lib/automaticQuantities";
import { explicitPriceBase } from "@/lib/dictionaryConversions";
import { ownQuantity } from "@/lib/presentationQuantity";
import { resolveClearCases } from "@/lib/recalculateDictionary";
import PresentationPriceComparison from "@/components/PresentationPriceComparison";
import { useEffect, useMemo, useRef, useState } from "react";
import { suppliersRepo } from "@/lib/db";
import { comparePiece, groupPieces, ownPresentationQuantity } from "@/lib/pieceIdentity";
import { savePieceLinks } from "@/lib/pieceLinks";
import { formatPrice } from "@/lib/normalize";
import FamilyBatchReview from "./FamilyBatchReview";
import type { ComparisonSession, DiscontinuedCode, Equivalence, PriceListItem, Product, Supplier } from "@/types/database";
type Progress = { activeId: string; deferred: string[]; filter: string; catalogQuery: string; queries: Record<string, string> };
export default function CatalogIdentificationReview({ session, products, items, initialProductId, onRefresh, onClose }: {
  session: ComparisonSession; products: Product[]; items: PriceListItem[]; equivalences: Equivalence[]; discontinued: DiscontinuedCode[];
  ignoreEtPrefix?: boolean; initialProductId?: string; onRefresh: () => Promise<void>; onClose: () => void;
}) {
  const storageKey = "pricecore:piece-review:" + session.id;
  const [progress, setProgress] = useState<Progress>(() => {
    try { const p = JSON.parse(localStorage.getItem(storageKey) ?? "null"); return { activeId: initialProductId ?? p?.activeId ?? "", deferred: Array.isArray(p?.deferred) ? p.deferred.filter((x: unknown) => typeof x === "string") : [], filter: initialProductId ? "all" : p?.filter ?? "pending", catalogQuery: p?.catalogQuery ?? "", queries: p?.queries ?? {} }; }
    catch { return { activeId: initialProductId ?? "", deferred: [], filter: initialProductId ? "all" : "pending", catalogQuery: "", queries: {} }; }
  });
  const [supplier, setSupplier] = useState<Supplier | null>(null), [family, setFamily] = useState(false);
  const [candidate, setCandidate] = useState<PriceListItem | null>(null), [quantity, setQuantity] = useState<Record<string, string>>({});
  const [supplierQuantity, setSupplierQuantity] = useState("1"), [confirmed, setConfirmed] = useState(false);
  const [exception, setException] = useState(false), [reason, setReason] = useState("");
  const [summary, setSummary] = useState("");
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [limit, setLimit] = useState(20);
  const searchRef = useRef<HTMLInputElement>(null);
  const availabilitySaving = useRef(false);
  const linkedIds = new Set(items.filter(i => i.match_state === "safe" && (!i.price_basis || i.matched_presentations?.length)).flatMap(i => i.matched_presentations?.map(c => c.product_id) ?? [i.matched_product_id]));
  const availableGroups = useMemo(() => groupPieces(products.filter(p => !p.supplier_discontinued)), [products]);
  const stoppedGroups = useMemo(() => groupPieces(products.filter(p => p.supplier_discontinued)), [products]);
  const groups = progress.filter === "discontinued" ? stoppedGroups : availableGroups;
  const pending = availableGroups.filter(g => g.some(p => !linkedIds.has(p.id)));
  const visible = groups.filter(g => {
    const deferred = progress.deferred.includes(g[0].id);
    return (progress.filter === "discontinued" || progress.filter === "all" || progress.filter === "deferred" && deferred || progress.filter === "pending" && !deferred && g.some(p => !linkedIds.has(p.id))) &&
      g.some(p => (p.code + " " + p.description).toLowerCase().includes(progress.catalogQuery.toLowerCase().trim()));
  });
  const active = visible.find(g => g.some(p => p.id === progress.activeId)) ?? visible[0];
  const activeId = active?.[0].id ?? "", query = progress.queries[activeId] ?? "";
  useEffect(() => { void suppliersRepo.get(session.supplier_id).then(s => setSupplier(s ?? null)); }, [session.supplier_id, items]);
  useEffect(() => { try { localStorage.setItem(storageKey, JSON.stringify(progress)); } catch { /* La revisión sigue disponible. */ } }, [progress, storageKey]);
  useEffect(() => {
    setCandidate(null); setConfirmed(false); setException(false); setReason(""); setError(""); setLimit(20);
    // An identified item resumes its current link instead of asking for identity again.
    const links = active && active.every(p => !p.supplier_discontinued) ? items.filter(i => i.match_state === "safe" && (i.matched_presentations?.some(c => active.some(p => p.id === c.product_id)) || active.some(p => p.id === i.matched_product_id))) : [];
    if (links.length === 1) choose(links[0]);
    searchRef.current?.focus();
  }, [activeId, items]);
  const candidates = useMemo(() => {
    if (!active || progress.filter === "discontinued") return [];
    const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
    const ownTerms = active[0].description.toLowerCase().split(/\W+/).filter(w => w.length > 3);
    return items.filter(i => i.match_state !== "discontinued" && (!terms.length || terms.every(t => (i.supplier_code + " " + i.supplier_description).toLowerCase().includes(t))))
      .map(item => { const check = comparePiece(active[0], item, supplier?.family_equivalences); return { item, check,
        rank: (check.compatible ? 200 : 0) + (active.some(p => p.code === item.supplier_code) ? 100 : 0) + ownTerms.filter(t => item.supplier_description.toLowerCase().includes(t)).length * 5 - check.differences.length * 20 }; })
      .filter(r => terms.length || r.rank > 0).sort((a, b) => b.rank - a.rank);
  }, [active, items, query, supplier, progress.filter]);
  const check = active && candidate ? comparePiece(active[0], candidate, supplier?.family_equivalences) : null;
  const currentLinks = active ? items.filter(i => i.match_state === "safe" && (i.matched_presentations?.some(c => active.some(p => p.id === c.product_id)) || active.some(p => p.id === i.matched_product_id))) : [];
  const replacing = !!candidate && currentLinks.some(i => i.id !== candidate.id);
  const quantitiesValid = !!candidate && Number(supplierQuantity) > 0 && Number.isFinite(Number(supplierQuantity)) && active?.every(p => Number(quantity[p.id]) > 0 && Number.isFinite(Number(quantity[p.id])));
  function choose(item: PriceListItem) {
    setCandidate(item); setException(false); setReason(""); setError("");
    const inferred = (active ?? []).map(p => item.matched_presentations?.find(c => c.product_id === p.id) ?? automaticPresentationConversion(item, p));
    setConfirmed(inferred.length > 0 && inferred.every(c => !!c && !c.basis_conflict));
    setSupplierQuantity(String(inferred.find(c => c)?.supplier_quantity ?? explicitPriceBase(item) ?? ""));
    setQuantity(Object.fromEntries((active ?? []).map((p, index) => {
      const own = ownQuantity(p);
      return [p.id, String(inferred[index]?.own_quantity ?? own.quantity ?? (!own.indicated ? 1 : ""))];
    })));
  }
  async function resolve() {
    if (busy) return;
    setBusy(true); setError(""); setSummary("");
    try {
      const result = await resolveClearCases(session.id);
      await onRefresh();
      setSummary(`${result.resolved} resueltos · ${result.requiresReview} requieren revisión · ${result.ready} listos para aprobar · ${result.unchanged} sin cambios. No se aprobaron precios.`);
    } catch (e) { setError(e instanceof Error ? e.message : "No se pudieron resolver los pendientes."); }
    finally { setBusy(false); }
  }
  function next(defer = false) {
    const index = visible.findIndex(g => g[0].id === activeId), nextGroup = visible[index + 1] ?? visible[0];
    setProgress(p => ({ ...p, activeId: nextGroup?.[0].id ?? "", deferred: defer ? [...new Set([...p.deferred, activeId])] : p.deferred.filter(id => id !== activeId) }));
    setCandidate(null); setConfirmed(false);
  }
  async function availability(discontinued: boolean) {
    if (!active || busy || availabilitySaving.current) return;
    availabilitySaving.current = true; setBusy(true); setError(""); setSummary("");
    let stored = false;
    try {
      await setCatalogDiscontinued(session, active.map(p => p.id), discontinued);
      stored = true; next(); await onRefresh();
      setSummary(discontinued ? "Artículo apartado y recordado para este proveedor. Podés reactivarlo desde Discontinuados o deshacer la acción." : "Artículo reactivado. Podés vincularlo de nuevo o usar Resolver casos claros para recuperar una conversión aprendida.");
    } catch (e) {
      setError(stored ? "La decisión se guardó, pero no se pudo actualizar la pantalla. Volvé a abrir esta comparación." : e instanceof Error ? e.message : "No se pudo guardar la disponibilidad.");
    } finally { availabilitySaving.current = false; setBusy(false); }
  }
  async function save() {
    if (!candidate || !active || active.some(p => p.supplier_discontinued) || !confirmed || busy) return;
    setBusy(true); setError("");
    try {
      await savePieceLinks(session, [{ itemId: candidate.id, conversions: active.map(p => ({ product_id: p.id, supplier_quantity: Number(supplierQuantity), own_quantity: Number(quantity[p.id]) })), confirmPriceBase: true, confirmAttributeDifferences: exception, exceptionReason: exception ? reason : undefined }]);
      next(); await onRefresh();
    } catch (e) { setError(e instanceof Error ? e.message : "No se pudo guardar."); }
    finally { setBusy(false); }
  }
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3"><button onClick={onClose} className="text-sm underline">← Volver a precios</button><span className="text-sm">{pending.length} piezas pendientes · {pending.reduce((n, g) => n + g.filter(p => !linkedIds.has(p.id)).length, 0)} presentaciones · {progress.deferred.length} para después · {products.filter(p => p.supplier_discontinued).length} discontinuados</span><button disabled={busy} onClick={resolve} className="rounded bg-teal-500 px-3 py-2 text-sm text-white disabled:opacity-40">{busy ? "Resolviendo…" : "Resolver casos claros"}</button><button aria-pressed={family} onClick={() => setFamily(!family)} className="rounded border px-3 py-2 text-sm">Revisar por familia</button></div>
    <p className="text-sm text-steel-600">Identificar artículo → Confirmar cantidades → Aprobar precio (en resultados)</p>
    {summary && <p role="status" className="rounded bg-teal-50 p-3 text-sm">{summary}</p>}
    {error && <p role="alert" className="text-danger-500">{error}</p>}
    {family && supplier && <FamilyBatchReview supplier={supplier} session={session} products={products.filter(p => !p.supplier_discontinued)} items={items} onSaved={onRefresh} onIndividual={id => { setFamily(false); setProgress(p => ({ ...p, activeId: id, filter: "all", catalogQuery: "" })); }}/>}
    <div className="grid items-start gap-4 lg:grid-cols-[17rem_1fr]">
      <aside className="panel space-y-3 p-3">
        <label className="block text-xs">Mis artículos<input aria-label="Filtrar mis artículos" className="mt-1 w-full rounded border p-2" value={progress.catalogQuery} onChange={e => setProgress(p => ({ ...p, catalogQuery: e.target.value }))}/></label>
        <select aria-label="Estado de las piezas" className="w-full rounded border p-2 text-sm" value={progress.filter} onChange={e => setProgress(p => ({ ...p, filter: e.target.value }))}><option value="pending">Pendientes</option><option value="deferred">Para después</option><option value="all">Todas / reemplazar vínculo</option><option value="discontinued">Discontinuados</option></select>
        <div className="max-h-[65vh] overflow-auto">{visible.map(g => <button disabled={busy} key={g[0].id} aria-current={g[0].id === activeId} onClick={() => setProgress(p => ({ ...p, activeId: g[0].id }))} className={"mb-1 block w-full rounded p-2 text-left text-xs " + (g[0].id === activeId ? "bg-teal-50 ring-1 ring-teal-500" : "bg-steel-50")}><b>{g.map(p => p.code).join(" / ")}</b><p>{g[0].description}</p><span>{g.length} presentación(es)</span></button>)}</div>
      </aside>
      {active ? <section className="panel space-y-4 p-4">
        {progress.filter === "discontinued" && <p className="rounded bg-amber-50 p-3 text-sm">Artículo marcado discontinuado / no disponible para este proveedor. Reactivalo para volver a vincularlo.</p>}
        <div className="grid gap-4 md:grid-cols-2">
          <div><h2 className="font-display text-lg">Mi artículo</h2>{active.map(p => <div key={p.id} className="mt-2 rounded bg-steel-50 p-2 text-sm"><b className="font-mono">{p.code}</b><p>{p.description}</p><p>{ownQuantity(p).commercialSet ? `${ownQuantity(p).quantity ?? "?"} juego(s)${ownQuantity(p).contents === undefined ? "" : ` · contenido: ${ownQuantity(p).contents} piezas`}` : p.unit || (candidate && quantitiesValid ? `${quantity[p.id]} unidad(es) de mi presentación` : "Cantidad por confirmar")} · {formatPrice(p.current_price, p.currency)}</p></div>)}</div>
          <div><h2 className="font-display text-lg">Proveedor</h2>{candidate ? <div className="mt-2 rounded bg-teal-50 p-2 text-sm"><b className="font-mono">{candidate.supplier_code}</b><p>{candidate.supplier_description}</p><p>Importe de origen: {candidate.raw_price}</p></div> : <p className="mt-2 text-sm text-steel-600">Elegí un candidato para comparar.</p>}</div>
        </div>
        {!!currentLinks.length && <div className="rounded border p-3 text-sm"><b>Vínculo actual</b>{currentLinks.map(i => <p key={i.id}>{i.supplier_code} · {i.supplier_description}<br/>Presentaciones: {active.filter(p => i.matched_product_id === p.id || i.matched_presentations?.some(c => c.product_id === p.id)).map(p => p.code).join(", ")}</p>)}{replacing && <p className="mt-2 font-semibold">Nuevo vínculo: {candidate!.supplier_code}. Presentaciones afectadas: {active.map(p => p.code).join(", ")}. Podés deshacer desde la barra superior.</p>}</div>}
        {check && (check.own.type || check.supplier.type || check.differences.length > 0) && <div className="overflow-auto"><table className="w-full text-left text-sm"><thead><tr><th>Atributo</th><th>Mi artículo</th><th>Proveedor</th></tr></thead><tbody>
          {([["type", "Tipo"], ["head", "Cabeza"], ["gauge", "Calibre Parker (Nº)"], ["diameter", "Diámetro (mm)"], ["length", "Largo (mm)"], ["finish", "Acabado"], ["material", "Material"], ["thread", "Rosca"]] as const).map(([key, label]) => <tr key={key} className={"border-t " + (check.differences.some(d => d.startsWith(label.split(" ")[0] + ":")) ? "bg-danger-50 font-semibold text-danger-500" : "")}><td className="p-2">{label}</td><td className="p-2">{check.own[key] ?? "Sin informar"}</td><td className="p-2">{check.supplier[key] ?? "Sin informar"}{key === "diameter" && check.supplier.diameterInferred ? " (estimado por calibre)" : ""}</td></tr>)}
        </tbody></table>{!!check.missing.length && <p className="mt-2 text-sm text-amber-600">Falta verificar: {check.missing.join(", ")}. Revisá las descripciones originales.</p>}</div>}
        <label className="block text-sm">Buscar en la lista del proveedor<input disabled={busy || progress.filter === "discontinued"} ref={searchRef} aria-label="Buscar proveedor por código o descripción" className="mt-1 w-full rounded border p-2" value={query} onChange={e => { setProgress(p => ({ ...p, queries: { ...p.queries, [activeId]: e.target.value } })); setLimit(20); }}/></label>
        <div className="max-h-64 space-y-2 overflow-auto">{candidates.slice(0, limit).map(({ item, check: c }) => <div key={item.id} className="rounded border p-2 text-sm"><b>{item.supplier_code}</b> · {item.supplier_description}<p className="mt-1 font-semibold">{c.supplier.measures || "Medidas sin interpretar"}{c.supplier.head ? " · " + c.supplier.head : ""}</p>
          {!!c.differences.length && <p className="text-danger-500">{c.differences.join(" · ")}</p>}
          {!!c.missing.length && (c.own.type || c.supplier.type) && <p className="text-xs text-amber-600">Falta: {c.missing.join(", ")}</p>}
          <SupplierCandidatePrice item={item}/>
          {active.map(p => { const conversion = item.matched_presentations?.find(c => c.product_id === p.id) ?? automaticPresentationConversion(item, p); return <PresentationPriceComparison key={p.id} compact product={p} item={item} supplierQuantity={conversion?.supplier_quantity ?? explicitPriceBase(item) ?? undefined} ownQuantity={conversion?.own_quantity ?? ownQuantity(p).quantity ?? ownPresentationQuantity(p) ?? undefined}/>; })}
          <button disabled={busy} className="mt-2 rounded border px-3 py-1 font-semibold text-teal-600" onClick={() => choose(item)}>Identificar artículo: {item.supplier_code}</button>
        </div>)}</div>
        {candidates.length > limit && <button className="text-sm underline" onClick={() => setLimit(n => n + 20)}>Ver 20 candidatos más</button>}
        {candidate && <form className="space-y-3 rounded border border-teal-500 p-3" onSubmit={e => { e.preventDefault(); return save(); }}>
          <h3 className="font-semibold">{confirmed ? "Cantidades resueltas" : "Confirmar cantidades de la pieza"}</h3>
          {confirmed && Number(supplierQuantity) === 1 && active.every(p => Number(quantity[p.id]) === 1) && active.some(p => automaticPresentationConversion(candidate, p)?.source === "automatic_code_price") && <p className="rounded bg-teal-50 p-2 text-sm">Resuelto por mismo código y precio dentro de ±30%: se usa 1 → 1. Podés editar la conversión; el precio sigue pendiente de aprobación.</p>}
          {active.some(p => ownQuantity(p).commercialSet) && <p className="text-sm">Las piezas dentro del juego describen su contenido. Las cantidades de abajo cuentan juegos completos.</p>}
          {!confirmed && active.map(p => <p key={p.id} className="text-sm text-amber-600">{missingQuantityReason(candidate, p)}</p>)}
          {candidate.matched_presentations?.filter(c => c.basis_conflict).map(c => <p key={c.product_id} role="alert" className="rounded bg-amber-50 p-2 text-sm">Base del Excel: {c.basis_conflict!.imported} unidades. Base del diccionario: {c.basis_conflict!.learned} unidades. Elegí la cantidad correcta antes de confirmar.</p>)}
          <p className="text-xs">Embalaje informado: {candidate.price_basis?.packaging_quantity ?? "sin informar"}. No determina la base del precio.</p>
          <label className="block text-sm">Unidades que cubre el precio del proveedor<input aria-label="Base del precio proveedor" type="number" min="0" step="any" disabled={busy} className="ml-2 w-28 rounded border p-2" value={supplierQuantity} onChange={e => { setSupplierQuantity(e.target.value); setConfirmed(false); }}/></label>
          {active.map(p => {
            return <label key={p.id} className="block rounded bg-teal-50 p-2 text-sm"><b>{p.code}</b> · Mi presentación
              <input aria-label={"Cantidad propia " + p.code} type="number" min="0" step="any" disabled={busy} className="ml-2 w-28 rounded border p-2" value={quantity[p.id] ?? ""} onChange={e => { setQuantity(q => ({ ...q, [p.id]: e.target.value })); setConfirmed(false); }}/>
              <p className="mt-1 text-xs text-steel-600">Cuenta: {candidate.raw_price} ÷ {supplierQuantity} × {quantity[p.id] || "?"}</p>
              <PresentationPriceComparison product={p} item={candidate} supplierQuantity={Number(supplierQuantity)} ownQuantity={Number(quantity[p.id])}/>
            </label>;
          })}
          {!!check?.differences.length && <div className="rounded bg-amber-50 p-3 text-sm"><p className="font-semibold">Diferencias: {check.differences.join(" · ")}</p><label><input type="checkbox" checked={exception} onChange={e => setException(e.target.checked)}/> Usar excepción manual para estas diferencias</label>{exception && <label className="mt-2 block">Motivo de la excepción (opcional)<input aria-label="Motivo de excepción manual" className="mt-1 w-full border p-2" value={reason} onChange={e => setReason(e.target.value)}/></label>}</div>}
          {!confirmed && <button type="button" disabled={busy || !quantitiesValid} className="rounded border px-3 py-2 text-sm disabled:opacity-40" onClick={() => setConfirmed(true)}>Confirmar cantidades</button>}
          <button type="submit" disabled={busy || active.some(p => p.supplier_discontinued) || !confirmed || !quantitiesValid || !!check?.differences.length && !exception} className="ml-2 rounded bg-teal-500 px-3 py-2 font-semibold text-white disabled:opacity-40">{busy ? "Guardando…" : replacing ? "Reemplazar vínculo y seguir" : "Guardar vínculo y seguir"}</button>
          <p className="text-xs text-steel-600">Guardar deja los precios pendientes. La aprobación se hace desde resultados.</p>
        </form>}
        <div className="rounded border p-3 text-sm">
          <p>{active.map(p => p.code).join(" / ")} · Se recuerda la disponibilidad para este proveedor.</p>
          <button disabled={busy || session.status !== "open"} onClick={() => availability(progress.filter !== "discontinued")} className="mt-2 rounded border px-3 py-2 font-semibold disabled:opacity-40">{progress.filter === "discontinued" ? "Reactivar artículo" : "Discontinuado / no disponible"}</button>
          {progress.filter !== "discontinued" && <p className="mt-1 text-xs text-steel-600">Aparta estas presentaciones y sus precios de esta comparación. Podés deshacer o reactivarlas desde Discontinuados.</p>}
        </div>
        <button disabled={busy} onClick={() => next(true)} className="text-sm underline">Dejar para después y seguir</button>
      </section> : <section className="panel p-5"><p>No quedan piezas en este filtro.</p><button className="mt-2 underline" onClick={() => setProgress(p => ({ ...p, filter: "deferred" }))}>Retomar las que dejé para después</button></section>}
    </div>
  </div>;
}
