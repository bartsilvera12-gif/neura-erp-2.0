"use client";

/**
 * Reporte diario de encomiendas (receta 201), en Caja › Pedidos de WhatsApp: los pedidos del día que
 * van por transportadora, con lo que pide la transportadora, y el Excel para descargar.
 */
import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Download, Loader2, Package, Truck, X } from "lucide-react";
import { CapaModal, ALTO_MAX_MODAL } from "@/components/CapaModal";
import { apiFetch } from "@/lib/api/client-fetch";
import { descargarArchivo } from "@/lib/api/client-blob";
import { BOTON, BOTON_PRIMARIO } from "@/modules/rrhh/ui";

type Fila = {
  pedido_id: string; pedido: string; nombre: string; celular: string; cedula: string; ciudad: string;
  transportadora: string; entrega: string; direccion: string; pagado: boolean; observacion: string; creado_at: string; despachada_at: string | null;
};
const hoyPY = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Asuncion" });

export function Encomiendas({ onClose, pendientes = false, onCambio }: { onClose: () => void; pendientes?: boolean; onCambio?: () => void }) {
  const [fecha, setFecha] = useState(hoyPY());
  const [marcando, setMarcando] = useState<string | null>(null);
  const filtro = pendientes ? "pendientes=1" : `fecha=${fecha}`;
  const [filas, setFilas] = useState<Fila[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [bajando, setBajando] = useState(false);

  const cargar = useCallback(async () => {
    setFilas(null);
    setError(null);
    try {
      setFilas((await apiFetch<{ filas: Fila[] }>(`/api/pedidos-mostrador/whatsapp/encomiendas?${filtro}`)).filas);
    } catch (e) {
      setError((e as Error).message);
      setFilas([]);
    }
  }, [filtro]);
  useEffect(() => { void cargar(); }, [cargar]);

  async function excel() {
    setBajando(true);
    try {
      await descargarArchivo(`/api/pedidos-mostrador/whatsapp/encomiendas?${filtro}&excel=1`, pendientes ? "Encomiendas_pendientes.xlsx" : `Envios_transportadora_${fecha}.xlsx`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBajando(false);
    }
  }
  async function despachar(f: Fila, despachada: boolean) {
    setMarcando(f.pedido_id);
    setError(null);
    try {
      await apiFetch("/api/pedidos-mostrador/whatsapp/encomiendas", { method: "POST", body: JSON.stringify({ pedido_id: f.pedido_id, despachada }) });
      if (pendientes) setFilas((x) => (x ?? []).filter((y) => y.pedido_id !== f.pedido_id));
      else setFilas((x) => (x ?? []).map((y) => (y.pedido_id === f.pedido_id ? { ...y, despachada_at: despachada ? new Date().toISOString() : null } : y)));
      onCambio?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setMarcando(null);
    }
  }
  const falta = (t: string) => (t ? t : <span className="text-amber-600">falta</span>);

  return (
    <CapaModal onClose={onClose}>
      <div className={`w-full max-w-6xl ${ALTO_MAX_MODAL} space-y-4 overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl`} onClick={(e) => e.stopPropagation()}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="flex items-center gap-2 text-base font-bold text-slate-900"><Package className="h-5 w-5 text-[var(--brand)]" /> {pendientes ? "Encomiendas pendientes" : "Encomiendas del día"}</p>
            <p className="mt-0.5 text-sm text-slate-500">
              {pendientes
                ? "Todas las encomiendas que todavía no salieron, de cualquier día. Cuando la despachen en la transportadora, tocá \"Despachada\" y sale de esta lista."
                : "Los pedidos que van por transportadora, con los datos que pide la transportadora. Se completa solo a medida que el bot carga los pedidos."}
            </p>
          </div>
          <button type="button" onClick={onClose} className="rounded-full p-1 text-slate-400 hover:text-slate-700" aria-label="Cerrar"><X className="h-5 w-5" /></button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {pendientes ? null : (
            <input type="date" value={fecha} max={hoyPY()} onChange={(e) => setFecha(e.target.value || hoyPY())}
              className="min-h-11 rounded-xl border border-slate-200 px-3 text-sm focus:border-[var(--brand)] focus:outline-none" />
          )}
          <span className="text-sm text-slate-500">{filas ? `${filas.length} ${filas.length === 1 ? "encomienda" : "encomiendas"}` : ""}</span>
          <button type="button" className={`${BOTON_PRIMARIO} ml-auto`} onClick={() => void excel()} disabled={bajando || !filas?.length}>
            {bajando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} Descargar Excel
          </button>
        </div>
        {error ? <p className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p> : null}
        {!filas ? (
          <div className="h-32 animate-pulse rounded-xl bg-slate-50" />
        ) : !filas.length ? (
          <p className="rounded-xl border border-dashed border-slate-200 p-6 text-center text-sm text-slate-400">{pendientes ? "No hay encomiendas pendientes de despachar 🎉" : "No hay encomiendas cargadas ese día."}</p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full min-w-[960px] text-left text-sm">
              <thead className="bg-[var(--brand)] text-xs font-semibold text-white">
                <tr>
                  {["Nombre y apellido", "Celular", "Cédula", "Ciudad de destino", "Transportadora", "Entrega", "Dirección (agencia o casa)", "Pedido", ...(pendientes ? ["Cargado"] : []), "Observación", ""].map((h) => (
                    <th key={h} className="px-3 py-2">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 align-top text-slate-700">
                {filas.map((f) => (
                  <tr key={f.pedido_id}>
                    <td className="px-3 py-2 font-semibold text-slate-900">{falta(f.nombre)}</td>
                    <td className="whitespace-nowrap px-3 py-2 tabular-nums">{f.celular}</td>
                    <td className="whitespace-nowrap px-3 py-2 tabular-nums">{falta(f.cedula)}</td>
                    <td className="px-3 py-2">{falta(f.ciudad)}</td>
                    <td className="px-3 py-2">{falta(f.transportadora)}</td>
                    <td className="px-3 py-2">{falta(f.entrega)}</td>
                    <td className="max-w-[280px] px-3 py-2 text-xs">{falta(f.direccion)}</td>
                    <td className="whitespace-nowrap px-3 py-2 font-semibold">{f.pedido}</td>
                    {pendientes ? <td className="whitespace-nowrap px-3 py-2 text-xs">{new Date(f.creado_at).toLocaleDateString("es-PY", { timeZone: "America/Asuncion", day: "2-digit", month: "2-digit" })}</td> : null}
                    <td className="max-w-[260px] px-3 py-2 text-xs">
                      <span className={`mr-1 inline-flex items-center gap-1 font-semibold ${f.pagado ? "text-emerald-700" : "text-amber-700"}`}>
                        {f.pagado ? <CheckCircle2 className="h-3.5 w-3.5" /> : null}
                      </span>
                      {f.observacion}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2">
                      {f.despachada_at ? (
                        <button type="button" onClick={() => void despachar(f, false)} disabled={marcando === f.pedido_id}
                          className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 ring-1 ring-emerald-200" title="Tocá para volver a pendiente">
                          <CheckCircle2 className="h-3.5 w-3.5" /> Despachada
                        </button>
                      ) : (
                        <button type="button" onClick={() => void despachar(f, true)} disabled={marcando === f.pedido_id}
                          className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50">
                          {marcando === f.pedido_id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Truck className="h-3.5 w-3.5" />} Despachada
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="flex justify-end"><button type="button" className={BOTON} onClick={onClose}>Cerrar</button></div>
      </div>
    </CapaModal>
  );
}
