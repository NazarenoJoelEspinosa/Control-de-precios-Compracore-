import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { comparisonSessionsRepo, suppliersRepo } from "@/lib/db";
import type { ComparisonSession } from "@/types/database";

interface DashboardData {
  sessions: ComparisonSession[];
  supplierNames: Map<string, string>;
}

const number = new Intl.NumberFormat("es-AR");

export default function DashboardPage() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    Promise.all([comparisonSessionsRepo.list(), suppliersRepo.list()])
      .then(([sessions, suppliers]) => {
        if (active) setData({ sessions, supplierNames: new Map(suppliers.map(supplier => [supplier.id, supplier.name])) });
      })
      .catch(() => {
        if (active) setError("No se pudieron cargar las comparaciones. Recargá la página para volver a intentar.");
      });
    return () => { active = false; };
  }, []);

  const open = data?.sessions.filter(session => session.status === "open") ?? [];
  const recent = data?.sessions.filter(session => session.status === "closed").slice(0, 5) ?? [];

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-2xl font-semibold text-ink">Resumen de comparaciones</h1>
        <Link
          to="/comparisons/new"
          className="rounded bg-teal-500 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-600"
        >
          Nueva comparación
        </Link>
      </header>

      {error ? (
        <p role="alert" className="rounded bg-danger-50 p-3 text-sm text-danger-500">{error}</p>
      ) : !data ? (
        <p role="status" className="text-sm text-steel-600">Cargando comparaciones…</p>
      ) : (
        <>
          <section aria-labelledby="open-comparisons">
            <h2 id="open-comparisons" className="mb-3 font-display text-lg font-semibold text-ink">
              En curso <span className="mono-num ml-1 text-sm text-steel-600">{number.format(open.length)}</span>
            </h2>
            {open.length ? (
              <ComparisonList sessions={open} supplierNames={data.supplierNames} />
            ) : (
              <div className="panel p-5 text-sm text-steel-600">
                {data.sessions.length ? "No hay comparaciones abiertas." : "Elegí un proveedor y cargá tu exportación de OneSoft y su lista nueva para empezar."}
              </div>
            )}
          </section>

          {recent.length > 0 && (
            <section aria-labelledby="recent-comparisons">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 id="recent-comparisons" className="font-display text-lg font-semibold text-ink">Finalizadas recientes</h2>
                <Link to="/history" className="text-sm font-medium text-teal-600 hover:underline">Ver historial completo</Link>
              </div>
              <ComparisonList sessions={recent} supplierNames={data.supplierNames} />
            </section>
          )}
        </>
      )}
    </div>
  );
}

function ComparisonList({ sessions, supplierNames }: { sessions: ComparisonSession[]; supplierNames: Map<string, string> }) {
  return (
    <ul className="panel divide-y divide-steel-100">
      {sessions.map(session => {
        const date = new Date(session.created_at).toLocaleDateString("es-AR");
        const supplierName = supplierNames.get(session.supplier_id) ?? "Proveedor sin nombre";
        const action = session.status === "open" ? "Continuar" : "Ver resultados";

        return (
          <li key={session.id}>
            <Link
              to={`/comparisons/${session.id}`}
              aria-label={`${action} comparación de ${supplierName} del ${date}`}
              className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2 px-4 py-4 hover:bg-steel-50 sm:px-5"
            >
              <div className="min-w-0 flex-1">
                <p className="break-words text-sm font-semibold text-ink">{supplierName}</p>
                <p className="mt-1 text-xs text-steel-600">
                  <time dateTime={session.created_at}>{date}</time>
                  {" · "}{number.format(session.total_items)} filas del proveedor
                  {" · "}{number.format(session.approved_changes ?? 0)} cambios aprobados
                </p>
              </div>
              <span className="shrink-0 rounded border border-steel-200 px-3 py-2 text-xs font-semibold text-teal-600">{action}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
