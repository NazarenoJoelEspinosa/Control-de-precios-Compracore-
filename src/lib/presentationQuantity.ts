import { stripAccents } from "./normalize";
import type { PriceListItem, Product } from "@/types/database";

export interface QuantityReading {
  quantity: number | null;
  indicated: boolean;
  reason?: string;
  dimension?: string;
  /** Number of components inside a complete set; not a price divisor. */
  contents?: number;
  commercialSet?: boolean;
}
const units = "(?:U|UN|UNI|UNID|UND|UNIDAD(?:ES)?|P|PZAS?|PZS?|PIEZAS?|PCS?)";
const packagingWord = /\b(?:CAJA|BOLSA|BULTO|EMBALAJE|CANT(?:IDAD)?\.?|ENVASE)\b/i;
const containerWord = /\b(?:PACK|JUEGO|JGO\.?|SET|KIT|LOTE|BLISTER|SURTIDO)\b/i;
function count(value: string): number | null {
  const n = Number(value.replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : null;
}
function textQuantities(description: string): number[] {
  const found: number[] = [];
  const add = (value: string) => { const n = count(value); if (n !== null) found.push(n); };
  for (const m of description.matchAll(new RegExp(`\\b(?:X\\s*)?(\\d+)\\s*${units}\\b`, "gi"))) add(m[1]);
  for (const m of description.matchAll(new RegExp(`X\\s*(\\d+)\\s*${units}\\b`, "gi"))) add(m[1]);
  for (const m of description.matchAll(/\b(?:PACK|LOTE)\s*(?:DE\s*)?(\d+)\b/gi)) add(m[1]);
  for (const m of description.matchAll(/\b(?:POR\s+UNIDAD|X\s*(?:U|UN|UNID|UNIDAD))\b/gi)) { if (m[0]) found.push(1); }
  if (/\bDOCENA\b/i.test(description)) found.push(12);
  if (/\b(?:POR\s+)?PAR\b/i.test(description)) found.push(2);
  // A suffix x100 after a word is a presentation. M6 x 100 and 4 x 100 mm are measures.
  for (const m of description.matchAll(/\bX\s*(\d+)(?![\d.,/])\b/gi)) {
    const before = description.slice(0, m.index).trimEnd();
    const after = description.slice(m.index! + m[0].length);
    if (/\d\s*$/.test(before) || /^\s*(?:MM|CM|MTS?|KG|GR|G|ML|L|PULG|["″/])/i.test(after)) continue;
    add(m[1]);
  }
  return [...new Set(found)];
}

/** Contents of one commercial set are not the number of sets covered by its price. */
export function commercialSetReading(description: string, unit: string) {
  const normalize = (value: string) => stripAccents(value).toUpperCase().replace(/[×✕]/g, "X");
  let text = normalize(description), label = normalize(unit).trim();
  if (!/\b(?:JUEGO|JGO\.?|SET|KIT|MALETIN|ESTUCHE)\b/.test(text + " " + label)) return { description: text, unit: label };
  const contents: number[] = [];
  const strip = (value: string) => value
    .replace(/\b(JUEGO|JGO\.?|SET|KIT|MALETIN|ESTUCHE)\s*(?:(?:DE|CON)\s*)?(\d+)(?![\d.,/])\b(?!\s*(?:MM|CM|MTS?|V|W|KG|ML|L)\b)/gi, (_all, kind: string, raw: string) => { contents.push(Number(raw)); return kind; })
    .replace(/\b(\d+)\s*(?:P|PZAS?|PZS?|PIEZAS?|PCS?|HERRAMIENTAS?)\b/gi, (_all, raw: string) => { contents.push(Number(raw)); return ""; });
  text = strip(text); label = strip(label).replace(/\b(JUEGO|JGO\.?|SET|KIT|MALETIN|ESTUCHE)\s+(?:DE|CON)\s*$/, "$1");
  const unique = [...new Set(contents)];
  if (!unique.length) return { description: text, unit: label, commercialSet: true };
  if (unique.length > 1 || unique.some(n => !(n > 0))) return { description: text, unit: label, reason: "Contenido del juego contradictorio o inválido; confirmá cuántas piezas incluye." };
  return { description: text, unit: label, commercialSet: true, contents: unique[0] };
}

/** Read quantity declarations, never dimensions or supplier packaging as a price base. */
export function presentationQuantity(description: string, unit: string, code = "", supplier = false): QuantityReading {
  const set = commercialSetReading(description, unit);
  if (set.reason) return { quantity: null, indicated: true, reason: set.reason };
  const text = set.description, label = set.unit;
  const metadata = set.commercialSet ? { commercialSet: true, contents: set.contents } : {};
  const quantities: number[] = [];
  let indicated = false, unknownUnit = false;
  if (label) {
    indicated = true;
    if (new RegExp(`^(?:X\\s*)?${units}\\.?$`).test(label)) quantities.push(1);
    else if (/^(?:X\s*)?\d+(?:[.,]\d+)?(?:\s*(?:U|UN|UNID|UND))?$/.test(label)) {
      const n = count(label.replace(/^X\s*/, "").replace(/\s*(?:UNID|UND|UN|U)$/, ""));
      if (n !== null) quantities.push(n); else unknownUnit = true;
    } else if (/^(?:KG|KGR|KILOGRAMOS?|M|MTS?|METROS?|L|LTS?|LITROS?)$/.test(label)) {
      return { quantity: 1, indicated: true, dimension: /^(?:KG|KGR|KILOGRAM)/.test(label) ? "kg" : /^(?:L|LIT)/.test(label) ? "l" : "m" };
    } else {
      const declared = textQuantities(label);
      if (declared.length) quantities.push(...declared);
      else if (!/^(?:JUEGO|JGO\.?|SET|KIT|MALETIN|ESTUCHE|PACK|CAJA|BOLSA|BULTO)$/.test(label)) unknownUnit = true;
    }
  }
  const packaging = packagingWord.test(text);
  const clean = text.replace(/\(\s*CANT(?:IDAD)?\.?\s*[:.]?\s*\d+\s*\)/gi, "")
    .replace(/\b(?:CAJA|BOLSA|BULTO|EMBALAJE|ENVASE)\s*(?:DE\s*|X\s*)?\d+\s*(?:UNIDADES|UNID\.?|U|PIEZAS)?/gi, "");
  quantities.push(...textQuantities(supplier ? clean : text));
  if (!supplier) {
    for (const m of text.matchAll(/\b(?:CAJA|BOLSA|BULTO|CANT(?:IDAD)?\.?)\s*(?:DE\s*|X\s*|[:.]\s*)?(\d+)\b/gi)) {
      const n = count(m[1]); if (n !== null) quantities.push(n);
    }
    // Own catalog suffix is an explicit presentation, e.g. EMXS4511X100.
    const suffix = code.toUpperCase().match(/X(\d+)\s*$/);
    if (suffix) { const n = count(suffix[1]); if (n !== null) quantities.push(n); }
  }
  if (/\bX\s*(?:-\s*\d+|0)\s*(?:U\b|UN\b|[*.)]|$)/i.test(text) || /X0\s*$/i.test(code)) return { quantity: null, indicated: true, reason: "La cantidad debe ser positiva; confirmá la presentación." };
  const distinct = [...new Set(quantities)];
  if (distinct.length > 1) return { quantity: null, indicated: true, reason: `Cantidades contradictorias: ${distinct.map(n => "x" + n).join(" / ")}.` };
  if (unknownUnit) return { quantity: null, indicated: true, reason: `Unidad «${unit}» sin interpretar.` };
  if (distinct.length === 1) return { quantity: distinct[0], indicated: true, ...metadata };
  if (set.commercialSet) return { quantity: 1, indicated: true, ...metadata };
  indicated ||= packaging || containerWord.test(text) || /\b(?:CANTIDAD|UNIDADES|UNID|PIEZAS|DOCENAS?|PARES?)\b/.test(text);
  return { quantity: null, indicated, ...(indicated ? { reason: "Presentación indicada sin una cantidad inequívoca." } : {}) };
}

export function ownQuantity(product: Product): QuantityReading { return presentationQuantity(product.description, product.unit, product.code); }
export function supplierPresentationQuantity(item: PriceListItem): QuantityReading {
  const read = presentationQuantity(item.supplier_description, item.supplier_unit, "", true);
  if (read.quantity === null && (item.price_basis?.packaging_quantity || item.price_basis?.original_base?.trim())) {
    return { ...read, indicated: true, reason: item.price_basis.original_base?.trim() ? `Base «${item.price_basis.original_base}» sin interpretar.` : "El embalaje informado no determina cuántas unidades cubre el precio." };
  }
  return read;
}
