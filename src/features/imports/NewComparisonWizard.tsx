import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import ImportCatalogForm from "@/features/catalog/ImportCatalogForm";
import SupplierImport from "@/components/SupplierImport";
import { suppliersRepo } from "@/lib/db";
import { persistSupplierImport } from "@/lib/supplierImport";
import { runMatchingForPriceList } from "@/lib/runMatching";
import type { Supplier } from "@/types/database";
export default function NewComparisonWizard() {
  const navigate = useNavigate();
  const [suppliers, setSuppliers] = useState<Supplier[]>([]), [supplierId, setSupplierId] = useState("");
  const [step, setStep] = useState(0);
  useEffect(() => { void suppliersRepo.list().then(all => setSuppliers(all.filter(s => s.active && !s.deleted_at))); }, []);
  const supplier = suppliers.find(s => s.id === supplierId);
  return <div className="mx-auto max-w-5xl space-y-5">
    <p className="eyebrow">Asistente</p><h1 className="font-display text-2xl">Nueva comparación</h1>
    <p className="text-sm text-steel-600">Cargar lista → Verificar importación → Identificar artículos → Confirmar presentaciones → Aprobar precios</p>
    <div className="panel space-y-4 p-5">
      <label className="block text-sm">Proveedor
        <select aria-label="Proveedor" value={supplierId} className="ml-3 rounded border p-2" onChange={e => { setSupplierId(e.target.value); setStep(0); }}>
          <option value="">Elegí un proveedor</option>{suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </label>
      {supplier && step === 0 && <><h2 className="font-display text-xl">Tu catálogo actual de OneSoft</h2><ImportCatalogForm key={supplierId} supplierId={supplierId} onDone={() => setStep(1)}/></>}
      {supplier && step === 1 && <><button className="text-sm underline" onClick={() => setStep(0)}>← Revisar mi catálogo</button>
        <SupplierImport key={supplierId} supplier={supplier} onApply={async input => {
          const priceListId = await persistSupplierImport(supplierId, input.fileName, input.rows, input.mapping, input.money, input.options);
          const sessionId = await runMatchingForPriceList(priceListId, supplierId);
          navigate("/comparisons/" + sessionId);
        }}/>
      </>}
    </div>
  </div>;
}
