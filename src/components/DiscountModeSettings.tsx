import type { DiscountMode } from "@/types/database";
export default function DiscountModeSettings({ label, mode, onChange, emptyIsZero, onEmptyChange }: {
  label: string; mode: DiscountMode; onChange: (mode: DiscountMode) => void; emptyIsZero: boolean; onEmptyChange: (value: boolean) => void;
}) {
  return <div className="space-y-2 rounded border p-3 text-sm">
    <label className="block">{label}<select aria-label={label} value={mode} onChange={e => onChange(e.target.value as DiscountMode)} className="mt-1 block w-full rounded border p-2">
      <option value="informative">Descuento sólo informativo; conservar el precio</option>
      <option value="before_discount">El precio está antes del descuento; calcular neto</option>
      <option value="net">El precio ya es neto; no descontar otra vez</option>
    </select></label>
    {mode === "before_discount" && <><p className="text-xs">Neto = precio × (1 − descuento / 100). Para 10+5, los descuentos se aplican sucesivamente. La variación se calcula entre precios netos.</p><label className="block text-xs"><input type="checkbox" checked={emptyIsZero} onChange={e => onEmptyChange(e.target.checked)}/> Confirmo que las celdas de descuento vacías significan 0%</label></>}
  </div>;
}
