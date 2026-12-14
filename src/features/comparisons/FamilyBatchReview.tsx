import { useMemo, useState } from "react";
import { familyProposals, ownPresentationQuantity } from "@/lib/pieceIdentity";
import { savePieceLinks, type LinkRequest } from "@/lib/pieceLinks";
import type { ComparisonSession, FamilyEquivalence, PriceListItem, Product, Supplier } from "@/types/database";
export default function FamilyBatchReview({ supplier, session, products, items, onSaved, onIndividual }: {
  supplier: Supplier; session: ComparisonSession; products: Product[]; items: PriceListItem[];
  onSaved: () => Promise<void>; onIndividual: (productId: string) => void;
}) {
  const [ownLabel, setOwnLabel] = useState(""), [supplierLabel, setSupplierLabel] = useState("");
  const [selected, setSelected] = useState<string[]>([]), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const rule: FamilyEquivalence = useMemo(() => ({ id: supplier.family_equivalences?.find(r => r.own_label.toUpperCase() === ownLabel.trim().toUpperCase())?.id ?? crypto.randomUUID(), own_label: ownLabel.trim(), supplier_label: supplierLabel.trim(), created_at: new Date().toISOString() }), [ownLabel, supplierLabel, supplier.family_equivalences]);
  const proposals = useMemo(() => rule.own_label && rule.supplier_label ? familyProposals(products, items, rule) : [], [products, items, rule]);
  const ready = proposals.filter(p => p.item && p.products.every(product => ownPresentationQuantity(product) !== null));
  async function save() {
    setBusy(true); setError("");
    try {
      const requests: LinkRequest[] = [];
      for (const proposal of ready.filter(p => selected.includes(p.products[0].id))) {
        const item = proposal.item!;
        const row = requests.find(r => r.itemId === item.id);
        const conversions = proposal.products.map(p => ({ product_id: p.id, supplier_quantity: item.price_basis?.quoted_quantity ?? 1, own_quantity: ownPresentationQuantity(p)! }));
        if (row) row.conversions.push(...conversions); else requests.push({ itemId: item.id, conversions });
      }
      await savePieceLinks(session, requests, rule); setSelected([]); await onSaved();
    } catch (e) { setError(e instanceof Error ? e.message : "No se pudo guardar el lote."); }
    finally { setBusy(false); }
  }
  return <section className="space-y-3 rounded border bg-white p-4">
    <h2 className="font-display text-xl">Enseñar equivalencia por familia</h2>
    <p className="text-sm text-steel-600">La equivalencia se recuerda sólo para {supplier.name}. Cada par conserva las medidas y especificaciones; el precio no identifica la pieza.</p>
    <div className="grid gap-3 md:grid-cols-2">
      <label className="text-sm">Texto en mis artículos<input aria-label="Texto de mi familia" className="mt-1 block w-full border p-2" value={ownLabel} onChange={e => { setOwnLabel(e.target.value); setSelected([]); }}/></label>
      <label className="text-sm">Equivale a este texto del proveedor<input aria-label="Texto de familia del proveedor" className="mt-1 block w-full border p-2" value={supplierLabel} onChange={e => { setSupplierLabel(e.target.value); setSelected([]); }}/></label>
    </div>
    <p className="text-xs">Ejemplo: C/RED-FRE → C/REDONDA ZN. Revisá cabeza, medidas y acabado antes de guardar.</p>
    {supplier.family_equivalences?.map(r => <button key={r.id} className="mr-2 rounded border px-2 py-1 text-xs" onClick={() => { setOwnLabel(r.own_label); setSupplierLabel(r.supplier_label); setSelected([]); }}>{r.own_label} → {r.supplier_label}</button>)}
    {!!proposals.length && <>
      <p className="text-sm">{proposals.reduce((n, p) => n + p.products.length, 0)} presentaciones · {ready.length} piezas con un candidato completo · {proposals.length - ready.length} para revisión individual</p>
      <label className="text-sm"><input type="checkbox" checked={ready.length > 0 && ready.every(p => selected.includes(p.products[0].id))} onChange={e => setSelected(e.target.checked ? ready.map(p => p.products[0].id) : [])}/> Seleccionar todas las compatibles</label>
      <div className="max-h-[30rem] overflow-auto"><table className="w-full text-left text-xs"><thead className="sticky top-0 bg-steel-50"><tr><th>Elegir</th><th>Mis códigos / presentaciones</th><th>Proveedor / medida interpretada</th><th>Revisión</th></tr></thead>
        <tbody>{proposals.map(p => <tr key={p.products[0].id} className="border-t align-top">
          <td className="p-2"><input type="checkbox" aria-label={"Seleccionar " + p.products[0].code} disabled={busy || !ready.includes(p)} checked={selected.includes(p.products[0].id)} onChange={e => setSelected(ids => e.target.checked ? [...ids, p.products[0].id] : ids.filter(id => id !== p.products[0].id))}/></td>
          <td className="p-2">{p.products.map(product => <p key={product.id}><b>{product.code}</b> x{ownPresentationQuantity(product) ?? "?"}</p>)}{p.products[0].description}</td>
          <td className="p-2">{p.item ? <><b>{p.item.supplier_code}</b><p>{p.item.supplier_description}</p><p>{p.candidates.find(c => c.item.id === p.item!.id)?.check.supplier.measures}</p></> : "Sin candidato único completo"}
            {p.candidates.filter(c => c.check.differences.length).slice(0,3).map(c => <p key={c.item.id} className="mt-2 font-semibold text-danger-500">Incompatible: {c.item.supplier_code} · {c.check.differences.join(" · ")}</p>)}
            <details className="mt-2"><summary>Candidatos e incompatibilidades</summary>{p.candidates.map(c => <p key={c.item.id} className={"mt-2 " + (c.check.differences.length ? "text-danger-500" : "")}><b>{c.item.supplier_code}</b> {c.item.supplier_description}<br/>{c.check.differences.join(" · ") || (c.check.missing.length ? "Falta: " + c.check.missing.join(", ") : "Compatible")}</p>)}</details>
          </td>
          <td className="p-2">{p.reason || (!ready.includes(p) ? "Falta la cantidad propia" : "Listo para confirmar")}<button className="mt-2 block text-teal-600 underline" onClick={() => onIndividual(p.products[0].id)}>Revisar individualmente</button></td>
        </tr>)}</tbody>
      </table></div>
      <button disabled={busy || !selected.length} className="rounded bg-teal-500 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40" onClick={() => void save()}>{busy ? "Guardando…" : "Guardar vínculos y cantidades del lote"}</button>
      <p className="text-xs text-steel-600">Los nuevos precios quedan pendientes de aprobación.</p>
    </>}
    {error && <p role="alert" className="text-danger-500">{error}</p>}
  </section>;
}
