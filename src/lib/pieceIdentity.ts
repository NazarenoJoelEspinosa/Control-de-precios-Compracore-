import type { FamilyEquivalence, PriceListItem, Product } from "@/types/database";
export interface PieceAttributes { type?: string; head?: string; gauge?: number; diameterInferred?: boolean; diameter?: number; length?: number; finish?: string; material?: string; thread?: string; measures: string }
export function normalizeMeasures(value: string): string {
  const fractions: Record<string, string> = { "¼": "1/4", "½": "1/2", "¾": "3/4", "⅛": "1/8", "⅜": "3/8", "⅝": "5/8", "⅞": "7/8" };
  return value.toUpperCase().replace(/[¼½¾⅛⅜⅝⅞]/g, f => " " + fractions[f])
    .replace(/(\d+)\s*[."″”]\s*(\d+)\s*\/\s*(\d+)/g, "$1 $2/$3")
    .replace(/[″“”]/g, '"').replace(/(\d+)\s*\/\s*(\d+)/g, "$1/$2")
    .replace(/(\d),(\d)/g, "$1.$2").replace(/[×✕]/g, "X").replace(/\s+/g, " ").trim();
}
export function ownPresentationQuantity(product: Pick<Product, "description" | "unit">): number | null {
  const unit = product.unit.trim();
  if (/^(?:X\s*)?(?:U|UN|UNIDAD(?:ES)?)$/i.test(unit)) return 1;
  const explicit = unit.match(/^(?:X\s*)?(\d+)(?:\s*(?:U|UN))?$/i);
  if (explicit) return Number(explicit[1]) || null;
  const tail = product.description.match(/(?:X\s*(U|UN|UNIDAD(?:ES)?|\d+(?:U)?))\s*[*~.)]*\s*$/i);
  return tail ? /^(U|UN|UNIDADES?)$/i.test(tail[1]) ? 1 : Number(tail[1].replace(/U$/i, "")) || null : null;
}
export function stripPresentation(description: string): string {
  return description.replace(/\(\s*cant(?:idad)?\.?\s*[:.]?\s*\d+\s*\)/gi, "")
    .replace(/X\s*(?:U|UN|UNIDAD(?:ES)?|(?:1000|100|50|25|10)(?:U)?)\s*[*~.)]*\s*$/i, "").replace(/\*/g, "").trim();
}
export function pieceGroupKey(product: Product): string {
  return normalizeMeasures(stripPresentation(product.description)).replace(/\b(?:POR UNIDAD|POR 100)\b/g, "").replace(/\s+/g, " ").trim() || product.code;
}
export function groupPieces(products: Product[]): Product[][] {
  const groups = new Map<string, Product[]>();
  for (const p of products) { const key = pieceGroupKey(p); const list = groups.get(key) ?? []; list.push(p); groups.set(key, list); }
  return [...groups.values()].map(group => group.sort((a,b) => (ownPresentationQuantity(a) ?? Infinity) - (ownPresentationQuantity(b) ?? Infinity) || a.code.localeCompare(b.code))).sort((a,b) => a[0].code.localeCompare(b[0].code, "es", {numeric:true}));
}
function scalar(text: string): number {
  const mixed = text.match(/^(\d+)\s+(\d+)\/(\d+)$/);
  if (mixed) return Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3]);
  if (text.includes("/")) { const [n, d] = text.split("/").map(Number); return n / d; }
  return Number(text);
}
export function pieceAttributes(description: string, rules: FamilyEquivalence[] = [], own = false): PieceAttributes {
  let value = description;
  if (own) for (const rule of rules) {
    if (value.toUpperCase().includes(rule.own_label.toUpperCase())) value = value.split(new RegExp(rule.own_label.replace(/[.*+?^{}$()|[\]\\]/g, "\\$&"), "ig")).join(rule.supplier_label);
  }
  const text = normalizeMeasures(stripPresentation(value));
  const type = /\bPARKER\b/.test(text) ? "Parker" : /GANCHO.*\bJ\b/.test(text) ? "Gancho J" :
    /MARIPOSA/.test(text) ? "Mariposa" : /\bTORN|C\/RED|C\/FRE|REDONDA|FRESAD/.test(text) ? "Tornillo" : /BULON|BULÓN/.test(text) ? "Bulón" : undefined;
  const head = /C\/FIJAD|CAB\.FIJAD/.test(text) ? "Fijadora" : /C\/RED-FRE/.test(text) ? undefined : /REDONDA|C\/RED\b/.test(text) ? "Redonda" : /FRESAD|C\/FRE/.test(text) ? "Fresada" : /HEXAG|C\/HEX/.test(text) ? "Hexagonal" : undefined;
  const finish = /\bZN\b|ZINC|CINC/.test(text) ? "Zincado" : /NEGRO|FOSFAT/.test(text) ? "Negro" : /\b(?:BRONC|BRONCEAD[OA]S?)\b/.test(text) ? "Bronceado" : undefined;
  const material = /INOX/.test(text) ? "Inoxidable" : /\bBRONCE\b/.test(text) ? "Bronce" : /LATON|LATÓN/.test(text) ? "Latón" : /ACERO/.test(text) ? "Acero" : undefined;
  const thread = /\bUNC\b/.test(text) ? "UNC" : /\bUNF\b/.test(text) ? "UNF" : /\bMETRIC|MÉTRIC/.test(text) ? "Métrica" : undefined;
  const number = "(?:\\d+\\s+\\d+\\/\\d+|\\d+\\/\\d+|\\d+(?:\\.\\d+)?)";
  const triple = type === "Parker" ? text.match(new RegExp("(\\d+)\\s*X\\s*(\\d+(?:\\.\\d+)?)\\s*X\\s*(" + number + ')\\s*(MM|CM|M|"|PULG)?')) : null;
  const dimensions = text.match(new RegExp("(" + number + ')\\s*(MM|CM|M|"|PULG)?\\s*X\\s*(' + number + ')\\s*(MM|CM|M|"|PULG)?'));
  const toMM = (raw: string, unit: string | undefined) => scalar(raw) * (unit === "CM" ? 10 : unit === "M" ? 1000 : unit === '"' || unit === "PULG" || raw.includes("/") ? 25.4 : 1);
  let diameter: number | undefined, length: number | undefined, gauge: number | undefined;
  let diameterInferred = false;
  if (dimensions) {
    diameter = toMM(dimensions[1], dimensions[2]); length = toMM(dimensions[3], dimensions[4] ?? (type === "Parker" || dimensions[1].includes("/") || dimensions[2] === '"' ? '"' : undefined));
    if (type === "Parker" && !dimensions[2] && !dimensions[1].includes("/")) {
      const numberGauge = Number(dimensions[1]), gaugeMM: Record<number, number> = { 4: 2.9, 6: 3.5, 7: 3.9, 8: 4.2, 10: 4.8, 12: 5.5, 14: 6.3 };
      if (gaugeMM[numberGauge] !== undefined) { gauge = numberGauge; diameter = gaugeMM[numberGauge]; diameterInferred = true; }
    }
  }
  if (triple) { gauge = Number(triple[1]); diameterInferred = false; diameter = Number(triple[2]); length = toMM(triple[3], triple[4] ?? '"'); }
  if (!dimensions && type === "Gancho J") {
    const mm = text.match(/(\d+(?:\.\d+)?)\s*MM/); if (mm) length = Number(mm[1]);
  }
  return { type, head, gauge, diameterInferred, diameter, length, finish, material, thread,
    measures: [diameter === undefined ? null : (diameterInferred ? "Ø aprox. " : "Ø ") + compact(diameter) + " mm", length === undefined ? null : "largo " + compact(length) + " mm"].filter(Boolean).join(" × ") };
}
function compact(n: number) { return Number(n.toFixed(4)).toLocaleString("es-AR", { maximumFractionDigits: 4 }); }
function sameParkerGauge(a: PieceAttributes, b: PieceAttributes): boolean {
  return a.type === "Parker" && b.type === "Parker" && a.gauge !== undefined && a.gauge === b.gauge;
}
export function comparePiece(product: Product, item: PriceListItem, rules: FamilyEquivalence[] = []) {
  const own = pieceAttributes(product.description, rules, true), supplier = pieceAttributes(item.supplier_description);
  const fields = [["type", "Tipo"], ["head", "Cabeza"], ["gauge", "Calibre"], ["diameter", "Diámetro"], ["length", "Largo"], ["finish", "Acabado"], ["material", "Material"], ["thread", "Rosca"]] as const;
  const differences: string[] = [], missing: string[] = [];
  const required = new Set<string>(own.type === "Gancho J" ? ["length"] : own.type ? ["diameter", "length", ...(["Tornillo", "Parker"].includes(own.type) ? ["head"] : [])] : []);
  for (const [key, label] of fields) {
    const a = own[key], b = supplier[key];
    // Un diámetro estimado desde el calibre no es una medida declarada por el proveedor.
    if (key === "diameter" && sameParkerGauge(own, supplier) && (own.diameterInferred || supplier.diameterInferred)) continue;
    if (a !== undefined && b !== undefined && (typeof a === "number" && typeof b === "number" ? Math.abs(a - b) > 0.02 : a !== b)) differences.push(label + ": " + a + " → " + b);
    if (required.has(key) && (a === undefined || b === undefined)) missing.push(label);
    if (a !== undefined && b === undefined && ["finish", "material", "thread"].includes(key)) missing.push(label);
  }
  if (!own.type || !supplier.type) missing.push("Tipo de pieza");
  return { own, supplier, differences, missing: [...new Set(missing)], compatible: !differences.length && !missing.length };
}
export function familyProposals(products: Product[], items: PriceListItem[], rule: FamilyEquivalence) {
  const indexed = items.map(item => ({ item, attributes: pieceAttributes(item.supplier_description) }));
  return groupPieces(products.filter(p => p.description.toUpperCase().includes(rule.own_label.toUpperCase()))).map(group => {
    const own = pieceAttributes(group[0].description, [rule], true);
    const reviewed = indexed.filter(({item, attributes}) => {
      const sameSize = own.diameter !== undefined && own.length !== undefined && attributes.diameter !== undefined && attributes.length !== undefined && (Math.abs(attributes.diameter - own.diameter) < 0.02 || sameParkerGauge(own, attributes) && (own.diameterInferred || attributes.diameterInferred)) && Math.abs(attributes.length - own.length) < 0.02;
      const missingSize = attributes.diameter === undefined || attributes.length === undefined;
      return sameSize || missingSize && item.supplier_description.toUpperCase().includes(rule.supplier_label.toUpperCase());
    }).map(({item}) => ({ item, check: comparePiece(group[0], item, [rule]) }));
    const compatible = reviewed.filter(r => r.check.compatible);
    return { products: group, candidates: reviewed, item: compatible.length === 1 ? compatible[0].item : null,
      reason: compatible.length > 1 ? "Más de un candidato compatible" : compatible.length === 0 ? "Faltan atributos o hay diferencias" : "" };
  });
}
