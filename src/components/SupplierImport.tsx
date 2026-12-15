import DiscountModeSettings from "./DiscountModeSettings";
import { useEffect, useMemo, useRef, useState } from "react";
import ImportMoneySettings from "./ImportMoneySettings";
import { parseSpreadsheetFile, type ParsedFile } from "@/lib/fileParsing";
import { suggestColumnMapping, type ColumnMapping } from "@/lib/columnMapping";
import { emptyMoneyOptions, inspectImportMoney, type ImportMoneyOptions } from "@/lib/importMoney";
import { acceptedImportRows, buildSupplierPreview, importFingerprint, isUnitPriceColumn, mappingFromConfig, parsePriceBase, type ImportRow, type SupplierImportOptions } from "@/lib/supplierImport";
import { supplierColumnConfigRepo, settingsRepo } from "@/lib/db";
import type { PriceChange, PriceListItem, Supplier } from "@/types/database";
import { formatPrice } from "@/lib/normalize";
const labels: Record<keyof ColumnMapping, string> = {
  code: "Código principal", alternateCode: "Código alternativo (si falta el principal)", description: "Descripción",
  price: "Precio", offerPrice: "Precio de oferta", base: "Base de cotización", packaging: "Cantidad de embalaje",
  unit: "Unidad / presentación informada", currency: "Moneda", brand: "Marca", ean: "EAN",
  discount: "Descuento del proveedor (opcional)",
};
export interface ImportSubmission {
  fileName: string; rows: ImportRow[]; mapping: ColumnMapping; money: ImportMoneyOptions; options: SupplierImportOptions;
}
export default function SupplierImport({ supplier, onApply, existing = [], changes = [], actionLabel = "Procesar comparación" }: {
  supplier: Supplier; onApply: (input: ImportSubmission) => Promise<void>; existing?: PriceListItem[]; changes?: PriceChange[]; actionLabel?: string;
}) {
  const [fileName, setFileName] = useState(""), [book, setBook] = useState<ParsedFile | null>(null);
  const [sheet, setSheet] = useState(0), [mapping, setMapping] = useState<ColumnMapping>({});
  const [money, setMoney] = useState(emptyMoneyOptions);
  const [options, setOptions] = useState<SupplierImportOptions>({ mode: "unit", baseRules: {} });
  const [choices, setChoices] = useState<Record<string, number>>({});
  const [omit, setOmit] = useState(false), [filter, setFilter] = useState("all"), [limit, setLimit] = useState(50);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const previewRef = useRef<HTMLDivElement>(null);
  const parsed = book?.sheets?.[sheet] ?? book;
  useEffect(() => { setLimit(50); }, [filter, sheet]);
  async function read(file: File) {
    setBusy(true); setError(""); setBook(null);
    try {
      const result = await parseSpreadsheetFile(file);
      const settings = await settingsRepo.get();
      const saved = settings.remember_column_mapping === false ? undefined : await supplierColumnConfigRepo.get(supplier.id);
      const remembered = mappingFromConfig(saved, result.headers, suggestColumnMapping(result.headers));
      setMapping(remembered);
      setOptions({ discountMode: saved?.discount_mode ?? "informative", emptyDiscountIsZero: saved?.discount_empty_is_zero === true, discountOffers: saved?.discount_offers === true, mode: saved?.price_mode ?? (remembered.base && !isUnitPriceColumn(remembered.price) ? "quoted" : "unit"), baseRules: saved?.base_rules ?? {}, useAlternateForConflicts: saved?.use_alternate_for_conflicts === true, ambiguousCodes: saved?.code_column === remembered.code && saved?.alternate_code_column === remembered.alternateCode ? saved?.ambiguous_primary_codes ?? [] : [] });
      setMoney({ ...emptyMoneyOptions(), numberFormat: saved?.price_number_format ?? "auto", preferOffer: saved?.prefer_offer ?? false });
      setChoices({}); setOmit(false); setBook(result); setSheet(0); setFileName(file.name);
    } catch (e) { setError(e instanceof Error ? e.message : "No se pudo abrir el archivo."); }
    finally { setBusy(false); }
  }
  const rows = useMemo(() => parsed ? buildSupplierPreview(parsed, mapping, money, options, supplier.default_currency, choices) : [],
    [parsed, mapping, money, options, supplier.default_currency, choices]);
  const oldByCode = useMemo(() => new Map(existing.map(i => [i.supplier_code, i])), [existing]);
  const counts = {
    accepted: acceptedImportRows(rows).length, alternate: rows.filter(r => r.item?.code_source === "alternate").length,
    omitted: rows.filter(r => ["omitted", "identical"].includes(r.status) || (r.status === "conflict" && choices[r.code] !== undefined)).length,
    errors: rows.filter(r => r.status === "error").length,
    conflicts: new Set(rows.filter(r => r.status === "conflict" && choices[r.code] === undefined).map(r => r.code)).size,
  };
  const accepted = acceptedImportRows(rows);
  const added = accepted.filter(r => !oldByCode.has(r.code));
  const identical = accepted.filter(r => oldByCode.has(r.code) && importFingerprint(oldByCode.get(r.code)!) === importFingerprint(r.item!));
  const changed = accepted.filter(r => oldByCode.has(r.code) && !identical.includes(r));
  const unknownBases = parsed && mapping.base ? [...new Set(parsed.rows.map(r => String(r[mapping.base!] ?? "").trim()))].filter(v => !parsePriceBase(v, {})) : [];
  const inspection = parsed ? inspectImportMoney(omit ? accepted.map(r => r.original) : parsed.rows, mapping, money) : null;
  const blockers = [
    ...(!mapping.code || !mapping.description || !mapping.price ? ["Elegí las columnas Código principal, Descripción y Precio."] : []),
    ...(counts.conflicts ? ["Hay " + counts.conflicts + " códigos repetidos con datos distintos. Elegí una versión de cada código o usá los códigos alternativos únicos. La casilla de omitir filas incompletas no resuelve estos conflictos."] : []),
    ...(counts.errors && !omit || rows.some(r => r.status === "omitted") && !omit ? ["Revisá las filas con errores y marcá la casilla si querés omitirlas."] : []),
    ...(inspection?.needsFormat ? ["Elegí los separadores de números de esta lista."] : []),
    ...(inspection?.unresolved ? ["Falta elegir o corregir la moneda de las filas que se van a cargar."] : []),
    ...(money.preferOffer && (!mapping.offerPrice || mapping.offerPrice === mapping.price) ? ["Elegí una columna de oferta distinta del precio normal."] : []),
    ...(options.mode === "quoted" && !mapping.base ? ["Elegí la columna Base de cotización."] : []),
    ...(!counts.accepted ? ["Todavía no hay filas válidas para procesar."] : []),
  ];
  const ready = blockers.length === 0;
  function showConflicts() {
    setFilter("conflicts"); setLimit(50);
    previewRef.current?.scrollIntoView({block:"center"}); previewRef.current?.focus();
  }
  const visible = rows.filter(r => filter === "all" || filter === "problems" && ["error", "conflict", "omitted"].includes(r.status) ||
    filter === "alternate" && r.item?.code_source === "alternate" || filter === "conflicts" && !!r.conflictKey);
  return <div className="space-y-4">
    <h2 className="font-display text-xl">Cargar lista → Verificar importación</h2>
    <label className="block text-sm font-medium">Archivo del proveedor
      <input type="file" accept=".xlsx,.xls,.csv" disabled={busy} className="mt-1 block w-full" onChange={e => { if (e.target.files?.[0]) return read(e.target.files[0]); }}/>
    </label>
    {error && <p role="alert" className="rounded bg-danger-50 p-3 text-danger-500">{error}</p>}
    {parsed && <>
      {(book?.sheets?.length ?? 0) > 1 && <label className="block text-sm">Hoja que se va a cargar
        <select aria-label="Hoja" value={sheet} className="ml-2 border p-2" onChange={e => {
          const index = Number(e.target.value), next = book!.sheets![index]; setSheet(index);
          setMapping(mappingFromConfig(undefined, next.headers, mapping)); setChoices({}); setOmit(false);
        }}>{book!.sheets!.map((s, i) => <option key={i} value={i}>{s.sheetName} ({s.rows.length} filas)</option>)}</select>
        <p className="text-xs text-steel-600">Cada hoja se verifica por separado. Podés agregar las demás como complemento.</p>
      </label>}
      <div className="grid gap-3 md:grid-cols-2">{(Object.keys(labels) as (keyof ColumnMapping)[]).map(field =>
        <label key={field} className="text-sm">{labels[field]} {["code", "description", "price"].includes(field) ? "*" : ""}
          <select aria-label={labels[field]} className="mt-1 block w-full rounded border p-2" value={mapping[field] ?? ""}
            onChange={e => { setMapping({ ...mapping, [field]: e.target.value || undefined }); setChoices({}); setOmit(false); if (field === "code" || field === "alternateCode") setOptions(o => ({...o,ambiguousCodes:[]})); }}>
            <option value="">Sin columna</option>{parsed.headers.map(h => <option key={h} value={h}>{h}</option>)}
          </select>
        </label>)}</div>
      <fieldset className="rounded border p-3 text-sm"><legend>Qué importe trae la columna Precio</legend>
        <label className="mr-5"><input type="radio" name="price-mode" checked={options.mode === "unit"} onChange={() => setOptions({ ...options, mode: "unit" })}/> Precio unitario (ya calculado)</label>
        <label><input type="radio" name="price-mode" checked={options.mode === "quoted"} onChange={() => setOptions({ ...options, mode: "quoted" })}/> Precio cotizado por una base de unidades</label>
        <p className="mt-2 text-xs text-steel-600">El embalaje no divide el precio. En precio unitario se usa el valor elegido directamente; en precio cotizado se divide una sola vez por la base.</p>
        {options.mode === "quoted" && !mapping.base && <p role="alert" className="text-danger-500">Elegí la columna Base de cotización.</p>}
        {unknownBases.slice(0, 20).map(value => <label key={value} className="mt-2 block">Base «{value || "(vacía)"}»: unidades que cubre
          <input aria-label={"Unidades para base " + (value || "vacía")} type="number" min="1" value={options.baseRules[value] ?? ""} className="ml-2 w-28 border p-1" onChange={e => setOptions({ ...options, baseRules: { ...options.baseRules, [value]: Number(e.target.value) } })}/>
        </label>)}
      </fieldset>
      <label className="block text-sm"><input type="checkbox" checked={money.preferOffer === true} onChange={e => setMoney({ ...money, preferOffer: e.target.checked })}/> Usar oferta válida; si está vacía o en cero, usar precio normal</label>
      <ImportMoneySettings rows={parsed.rows} mapping={mapping} value={money} onChange={setMoney}/>
      <DiscountModeSettings label="Precio proveedor y descuento" mode={options.discountMode ?? "informative"} onChange={discountMode => setOptions({ ...options, discountMode })} emptyIsZero={options.emptyDiscountIsZero === true} onEmptyChange={emptyDiscountIsZero => setOptions({ ...options, emptyDiscountIsZero })}/>
      {money.preferOffer && options.discountMode === "before_discount" && <label className="block text-xs"><input type="checkbox" checked={options.discountOffers === true} onChange={e => setOptions({ ...options, discountOffers: e.target.checked })}/> La oferta también está antes del descuento; descontarla. Si no se marca, la oferta se toma como neta.</label>}
      {mapping.alternateCode && <label className="block rounded border p-3 text-sm"><input type="checkbox" aria-label="Usar alternativos para códigos repetidos" checked={options.useAlternateForConflicts === true} onChange={e => setOptions({...options,useAlternateForConflicts:e.target.checked})}/> Usar el código alternativo en códigos principales repetidos<p className="mt-1 text-xs text-steel-600">Conserva las distintas filas cuando cada una tiene un código alternativo propio. Si un alternativo falta o también está repetido con datos distintos, se mantiene el conflicto para revisar. Se recuerda para este proveedor.</p></label>}
      <div className="rounded bg-steel-50 p-3 text-sm" aria-live="polite">
        <b>{parsed.rows.length} filas leídas · {counts.accepted} válidas · {counts.alternate} con código alternativo · {counts.omitted} omitidas · {counts.errors} con errores · {counts.conflicts} códigos en conflicto</b>
        {counts.conflicts > 0 && <button onClick={showConflicts} className="mt-2 block font-semibold text-amber-600 underline">Revisar {counts.conflicts} códigos en conflicto</button>}
        {existing.length > 0 && <p className="mt-2">{added.length} nuevas · {identical.length} idénticas · {changed.length} modificarían datos existentes</p>}
      </div>
      <label className="text-sm">Ver <select aria-label="Filtrar vista previa" value={filter} onChange={e => setFilter(e.target.value)} className="border p-1"><option value="all">Todas las filas</option><option value="problems">Problemas y conflictos</option><option value="alternate">Código alternativo</option><option value="conflicts">Sólo códigos en conflicto</option></select></label>
      <div ref={previewRef} tabIndex={-1} aria-label="Vista previa de importación" className="max-h-[32rem] overflow-auto rounded border">
        <table className="w-full text-left text-xs"><thead className="sticky top-0 bg-steel-50"><tr>{["Hoja / fila", "Código", "Descripción original", "Precio y cuenta", "Estado / motivo"].map(h => <th key={h} className="p-2">{h}</th>)}</tr></thead>
          <tbody>{visible.slice(0, limit).map(r => {
            const item = r.item, old = oldByCode.get(r.code), approved = changes.filter(c => c.price_list_item_id === old?.id && c.status === "approved");
            return <tr key={r.index} className={"border-t " + (["error", "conflict"].includes(r.status) ? "bg-amber-50" : "")}>
              <td className="p-2">{r.source.sheet}<br/>Fila {r.source.row}</td>
              <td className="p-2 font-mono">{r.code || "Vacío"}{item?.code_source === "alternate" && <b className="block text-teal-600">Respaldo</b>}</td>
              <td className="max-w-xs p-2">{String(r.original[mapping.description ?? ""] ?? "")}<details><summary>Valores originales</summary><pre className="max-w-xs whitespace-pre-wrap">{JSON.stringify(r.original, null, 2)}</pre></details></td>
              <td className="p-2">{item?.discount_applied && <p>Precio neto antes de convertir: {formatPrice(item.parsed_price!)}, descuento {item.discount}</p>}{item?.price_basis?.quantity_source === "unknown" ? <>Base por resolver al comparar: se usarán el diccionario y las presentaciones. Importe de origen: {formatPrice(item.price_basis.original_amount)}. No se divide hasta resolverla.</> : item?.price_basis ? <>{formatPrice(item.price_basis.net_amount ?? item.price_basis.original_amount)} ÷ {item.price_basis.quoted_quantity} = {item.price_basis.unit_price.toLocaleString("es-AR", { maximumFractionDigits: 8 })} / unidad<br/>Embalaje: {item.price_basis.packaging_quantity ?? "sin informar"}</> : String(r.original[mapping.price ?? ""] ?? "")}
                {old && !identical.includes(r) && <p className="mt-1 font-semibold">Anterior: {old.raw_price}. {approved.length > 0 && <>Aprobado: {approved.map(c => formatPrice(c.final_new_price ?? c.new_price)).join(" / ")}. El nuevo importe quedará pendiente.</>}</p>}
              </td>
              <td className="p-2">{r.reason || "Válida"}{r.conflictKey && <label className="mt-2 block font-semibold"><input type="radio" name={"conflict-" + r.code} checked={choices[r.code] === r.index} onChange={() => setChoices({ ...choices, [r.code]: r.index })}/> Usar esta fila</label>}</td>
            </tr>;
          })}</tbody>
        </table>
      </div>
      {visible.length > limit && <button className="text-sm underline" onClick={() => setLimit(n => n + 100)}>Mostrar 100 filas más ({visible.length - limit} restantes)</button>}
      {(counts.errors > 0 || rows.some(r => r.status === "omitted")) && <label className="block rounded bg-amber-50 p-3 text-sm"><input type="checkbox" checked={omit} onChange={e => setOmit(e.target.checked)}/> Revisé los problemas y quiero continuar omitiendo esas filas. El informe quedará guardado.</label>}
      {blockers.length > 0 && <div role="status" aria-label="Pendientes para procesar" className="rounded border border-amber-200 bg-amber-50 p-3 text-sm"><p className="font-semibold">Para habilitar {actionLabel.toLowerCase()}:</p><ul className="mt-2 list-disc space-y-1 pl-5">{blockers.map(message => <li key={message}>{message}</li>)}</ul>{counts.conflicts > 0 && <button onClick={showConflicts} className="mt-2 font-semibold text-teal-600 underline">Ver las filas en conflicto</button>}</div>}
      <button disabled={busy || !ready} className="rounded bg-teal-500 px-4 py-2 font-semibold text-white disabled:opacity-40" onClick={async () => {
        setBusy(true); setError("");
        try { await onApply({ fileName, rows, mapping, money, options }); } catch (e) { setError(e instanceof Error ? e.message : "No se pudo guardar."); } finally { setBusy(false); }
      }}>{busy ? "Procesando…" : actionLabel}</button>
    </>}
  </div>;
}
