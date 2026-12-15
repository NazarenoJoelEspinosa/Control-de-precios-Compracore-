import type { DiscountMode } from "@/types/database";
export function parseDiscount(value: string | null | undefined): { factor: number; percent: number; components: number[] } {
  const text = value?.trim();
  if (!text) throw Error("Falta el descuento: indicá 0 si no hay descuento, confirmá que vacío significa 0%, o elegí precio ya neto.");
  const parts = text.split("+").map(part => part.trim().replace(/%$/, "").trim());
  if (!parts.length || parts.some(p => !/^\d+(?:[.,]\d+)?$/.test(p))) throw Error(`Descuento inválido: «${value}». Usá porcentajes como 10% o descuentos sucesivos 10+5.`);
  const numbers = parts.map(p => Number(p.replace(",", ".")));
  if (numbers.some(n => !Number.isFinite(n) || n < 0 || n > 100)) throw Error("Cada descuento debe estar entre 0% y 100%.");
  const factor = numbers.reduce((product, n) => product * (1 - n / 100), 1);
  return { factor, percent: (1 - factor) * 100, components: numbers };
}
/** Keep precision until presentation conversion; callers round only their final amount. */
export function discountedAmount(amount: number, discount: string | null | undefined, mode: DiscountMode = "informative", emptyIsZero = false): number {
  if (mode !== "before_discount") return amount;
  const result = amount * parseDiscount(!discount?.trim() && emptyIsZero ? "0" : discount).factor;
  if (!Number.isFinite(result)) throw Error("El precio neto no es válido.");
  return result;
}
export function compareDiscounts(previous?: string | null, incoming?: string | null): string {
  if (previous == null || !previous.trim()) return "Sin descuento informado en OneSoft";
  if (incoming == null || !incoming.trim()) return "Sin descuento informado por el proveedor";
  try {
    const a = parseDiscount(previous), b = parseDiscount(incoming);
    if (Math.abs(a.factor - b.factor) < 1e-10) return a.components.length === b.components.length && a.components.every((n, index) => n === b.components[index]) ? "Mismo descuento" : "Descuentos equivalentes";
    const points = b.percent - a.percent;
    return `Cambió: ${previous} → ${incoming} (${points > 0 ? "+" : ""}${points.toLocaleString("es-AR", { maximumFractionDigits: 2 })} puntos porcentuales)`;
  } catch { return previous.trim() === incoming.trim() ? "Mismo dato de descuento" : `Revisar descuentos: ${previous} → ${incoming}`; }
}
