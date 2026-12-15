import ImportCatalogForm from "./ImportCatalogForm";
import { useEffect, useState, type FormEvent } from "react";
import { getDB, productsRepo, suppliersRepo } from "@/lib/db";
import { formatPrice, parseDecimal } from "@/lib/normalize";
import type { Product, Supplier } from "@/types/database";

/**
 * El catálogo es una carpeta por proveedor: un mismo código puede existir en
 * dos proveedores distintos sin chocar, porque nunca se comparan ni se
 * guardan mezclados. Primero se elige la carpeta (proveedor), después se
 * trabaja adentro.
 */
export default function CatalogPage() {
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [counts, setCounts] = useState<Map<string, number>>(new Map());
  const [loading, setLoading] = useState(true);
  const [openSupplierId, setOpenSupplierId] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    const [supplierList, allProducts] = await Promise.all([suppliersRepo.list(), productsRepo.list()]);
    const byCount = new Map<string, number>();
    for (const p of allProducts) if (p.active) byCount.set(p.supplier_id, (byCount.get(p.supplier_id) ?? 0) + 1);
    setSuppliers(supplierList.filter(s => s.active && !s.deleted_at).sort((a, b) => a.name.localeCompare(b.name)));
    setCounts(byCount);
    setLoading(false);
  }

  useEffect(() => {
    load();
  }, []);

  const openSupplier = suppliers.find((s) => s.id === openSupplierId) ?? null;

  if (openSupplier) {
    return (
      <SupplierCatalogFolder
        supplier={openSupplier}
        onBack={() => {
          setOpenSupplierId(null);
          load();
        }}
      />
    );
  }

  return (
    <div>
      <div className="mb-6">
        <p className="eyebrow">Tu catálogo</p>
        <h1 className="font-display text-2xl font-semibold text-ink">Productos y precios actuales</h1>
        <p className="mt-1 text-sm text-steel-600">
          Una carpeta por proveedor — los códigos sólo se comparan y se guardan dentro de la carpeta de su propio
          proveedor, así que dos proveedores pueden compartir el mismo código sin pisarse.
        </p>
      </div>

      {loading ? (
        <p className="text-sm text-steel-600">Cargando...</p>
      ) : suppliers.length === 0 ? (
        <div className="panel p-8 text-center">
          <p className="font-display text-lg font-semibold text-ink">Todavía no cargaste proveedores</p>
          <p className="mt-1 text-sm text-steel-600">
            Creá un proveedor en la sección Proveedores antes de importar su catálogo.
          </p>
        </div>
      ) : (
        <div className="panel divide-y divide-steel-100">
          {suppliers.map((s) => {
            const count = counts.get(s.id) ?? 0;
            return (
              <button
                key={s.id}
                onClick={() => setOpenSupplierId(s.id)}
                className="flex w-full items-center justify-between px-4 py-3 text-left hover:bg-steel-50"
              >
                <span className="flex items-center gap-2 font-display text-sm font-semibold text-ink">
                  📁 {s.name}
                </span>
                <span className="text-xs text-steel-600">
                  {count} producto{count !== 1 ? "s" : ""}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function SupplierCatalogFolder({ supplier, onBack }: { supplier: Supplier; onBack: () => void }) {
  const [products, setProducts] = useState<Product[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [showImport, setShowImport] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);

  async function load() {
    const all = await productsRepo.listBySupplier(supplier.id);
    setProducts(all.filter(p => p.active).sort((a, b) => a.description.localeCompare(b.description)));
    setLoading(false);
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supplier.id]);

  const filtered = products.filter((p) => {
    if (!search) return true;
    const q = search.toLowerCase();
    return p.code.toLowerCase().includes(q) || p.description.toLowerCase().includes(q);
  });

  return (
    <div>
      <button onClick={onBack} className="mb-4 text-sm text-steel-600 hover:text-teal-600">
        ‹ Todos los proveedores
      </button>

      <div className="mb-6 flex items-center justify-between">
        <div>
          <p className="eyebrow">Carpeta de {supplier.name}</p>
          <h1 className="font-display text-2xl font-semibold text-ink">Catálogo de {supplier.name}</h1>
          <p className="mt-1 text-sm text-steel-600">
            Sólo productos de este proveedor. Un código puede tener varias presentaciones (x100, x10 o xU); se conservan como artículos separados.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => setShowAdd((v) => !v)}
            className="rounded border border-steel-200 px-4 py-2 text-sm font-medium text-steel-600 hover:bg-steel-50"
          >
            {showAdd ? "Cancelar" : "Agregar producto"}
          </button>
          <button
            onClick={() => setShowImport((v) => !v)}
            className="rounded bg-teal-500 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-600"
          >
            {showImport ? "Cancelar" : "Importar desde archivo"}
          </button>
        </div>
      </div>

      {showAdd && (
        <AddProductForm
          supplierId={supplier.id}
          onSaved={() => {
            setShowAdd(false);
            load();
          }}
        />
      )}

      {showImport && (
        <ImportCatalogForm
          supplierId={supplier.id}
          onDone={() => {
            setShowImport(false);
            load();
          }}
        />
      )}

      {editing && (
        <EditProductForm
          product={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            load();
          }}
        />
      )}

      <input
        placeholder="Buscar por código o descripción..."
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        className="mb-4 w-full max-w-sm rounded border border-steel-200 px-3 py-2 text-sm focus:border-teal-500"
      />

      {loading ? (
        <p className="text-sm text-steel-600">Cargando...</p>
      ) : products.length === 0 ? (
        <div className="panel p-8 text-center">
          <p className="font-display text-lg font-semibold text-ink">Todavía no cargaste el catálogo de {supplier.name}</p>
          <p className="mt-1 text-sm text-steel-600">
            Importá el archivo con sus productos y precios actuales, o agregalos uno por uno.
          </p>
        </div>
      ) : (
        <div className="panel overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-steel-100 bg-steel-50 text-left text-xs font-medium text-steel-600">
              <tr>
                <th className="px-3 py-2">Código</th>
                <th className="px-3 py-2">Descripción</th>
                <th className="px-3 py-2">Precio de comparación</th>
                <th className="px-3 py-2">Estado</th>
                <th className="px-3 py-2"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-steel-100">
              {filtered.slice(0, 300).map((p) => (
                <tr key={p.id} className="hover:bg-steel-50">
                  <td className="mono-num px-3 py-2 text-steel-600">{p.code}</td>
                  <td className="px-3 py-2 text-ink">{p.description}</td>
                  <td className="mono-num px-3 py-2 text-ink">{formatPrice(p.current_price, p.currency)}{p.price_before_discount !== undefined && <p className="text-xs text-steel-600">Lista original: {formatPrice(p.price_before_discount, p.currency)} · descuento {p.discount}</p>}</td>
                  <td className="px-3 py-2">
                    <span className={p.active ? "text-success-500" : "text-steel-600"}>
                      {p.active ? "Activo" : "Inactivo"}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right">
                    <button onClick={() => setEditing(p)} className="text-xs text-teal-600 hover:underline">
                      Editar
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {filtered.length > 300 && (
            <p className="px-4 py-2 text-center text-xs text-steel-600">
              Mostrando los primeros 300 de {filtered.length} resultados — refiná la búsqueda para ver el resto.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function AddProductForm({ supplierId, onSaved }: { supplierId: string; onSaved: () => void }) {
  const [code, setCode] = useState("");
  const [description, setDescription] = useState("");
  const [price, setPrice] = useState("");
  const [unit, setUnit] = useState("");
  const [currency, setCurrency] = useState<"ARS" | "USD">("ARS");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await productsRepo.upsertByCode(supplierId, {
        code: code.trim(),
        description: description.trim(),
        brand: "",
        unit,
        currency,
        current_price: parseDecimal(price),
        active: true,
      });
      setCode("");
      setDescription("");
      setPrice("");
      setUnit("");
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo guardar.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="panel mb-6 grid grid-cols-2 gap-4 p-5 md:grid-cols-4">
      <div>
        <label className="mb-1 block text-xs font-medium text-steel-800">Código</label>
        <input required value={code} onChange={(e) => setCode(e.target.value)} className="w-full rounded border border-steel-200 px-3 py-2 text-sm focus:border-teal-500" />
      </div>
      <div className="col-span-2">
        <label className="mb-1 block text-xs font-medium text-steel-800">Descripción</label>
        <input required value={description} onChange={(e) => setDescription(e.target.value)} className="w-full rounded border border-steel-200 px-3 py-2 text-sm focus:border-teal-500" />
      </div>
      <div>
        <label className="mb-1 block text-xs font-medium text-steel-800">Unidad</label>
        <input value={unit} onChange={(e) => setUnit(e.target.value)} className="w-full rounded border border-steel-200 px-3 py-2 text-sm focus:border-teal-500" />
      </div>
      <div>
        <label className="mb-1 block text-xs font-medium text-steel-800">Precio</label>
        <input required value={price} onChange={(e) => setPrice(e.target.value)} className="w-full rounded border border-steel-200 px-3 py-2 text-sm focus:border-teal-500" />
      </div>
      <div>
        <label className="mb-1 block text-xs font-medium text-steel-800">Moneda</label>
        <select value={currency} onChange={(e) => setCurrency(e.target.value as "ARS" | "USD")} className="w-full rounded border border-steel-200 px-3 py-2 text-sm focus:border-teal-500">
          <option value="ARS">ARS</option>
          <option value="USD">USD</option>
        </select>
      </div>
      <div className="flex items-end">
        <button type="submit" disabled={saving} className="rounded bg-teal-500 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-600 disabled:opacity-60">
          {saving ? "Guardando..." : "Agregar"}
        </button>
      </div>
      {error && <p className="col-span-full text-sm text-danger-500">{error}</p>}
    </form>
  );
}

function EditProductForm({ product, onClose, onSaved }: { product: Product; onClose: () => void; onSaved: () => void }) {
  const [description, setDescription] = useState(product.description);
  const [price, setPrice] = useState(String(product.current_price));
  const [error, setError] = useState("");
  const [currency, setCurrency] = useState(product.currency);
  const [unit, setUnit] = useState(product.unit);
  const [active, setActive] = useState(product.active);
  const [saving, setSaving] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
    const db = await getDB();
    await db.put("products", {
      ...product,
      currency,
      description: description.trim(),
      unit,
      current_price: parseDecimal(price),
      active,
      updated_at: new Date().toISOString(),
    });
    onSaved();
    } catch (e) { setError(e instanceof Error ? e.message : "No se pudo guardar"); }
    finally { setSaving(false); }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/20" onClick={onClose}>
      <form onSubmit={handleSubmit} className="panel w-full max-w-md space-y-3 p-5" onClick={(e) => e.stopPropagation()}>
        <p className="mono-num text-xs text-steel-600">{product.code}</p>
        <div>
          <label className="mb-1 block text-xs font-medium text-steel-800">Descripción</label>
          <input value={description} onChange={(e) => setDescription(e.target.value)} className="w-full rounded border border-steel-200 px-3 py-2 text-sm focus:border-teal-500" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-steel-800">Unidad</label>
            <input value={unit} onChange={(e) => setUnit(e.target.value)} className="w-full rounded border border-steel-200 px-3 py-2 text-sm focus:border-teal-500" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-steel-800">{product.discount_mode === "before_discount" ? "Precio neto de comparación" : "Precio"}</label>
            <input value={price} onChange={(e) => setPrice(e.target.value)} className="w-full rounded border border-steel-200 px-3 py-2 text-sm focus:border-teal-500" />
          </div>
        </div>
        <label className="block text-sm">Moneda del artículo<select value={currency} onChange={e => setCurrency(e.target.value as "ARS" | "USD")} className="field-control ml-2"><option value="ARS">ARS</option><option value="USD">USD</option></select></label>
        {error && <p role="alert" className="text-sm text-danger-500">{error}</p>}
        <label className="flex items-center gap-2 text-sm text-steel-800">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
          Activo (participa en el matching)
        </label>
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="rounded px-4 py-2 text-sm text-steel-600 hover:bg-steel-50">
            Cancelar
          </button>
          <button type="submit" disabled={saving} className="rounded bg-teal-500 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-600 disabled:opacity-60">
            {saving ? "Guardando..." : "Guardar"}
          </button>
        </div>
      </form>
    </div>
  );
}

