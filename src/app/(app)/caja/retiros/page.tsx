"use client";

/**
 * /caja/retiros — Retiros del delivery (receta 206): cuánto retiró cada delivery del local, cuánto
 * devolvió, cuánto entregó (sale solo de sus entregas) y cuánto le quedó en mano para el día siguiente.
 * El delivery anota sus retiros desde su página; acá se ven, se corrigen (ajustes) y se cargan a mano.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowDownToLine, ArrowUpFromLine, Package, RotateCw, Scale, Trash2, TriangleAlert } from "lucide-react";
import { apiFetch } from "@/lib/api/client-fetch";
import { useFuncion } from "@/lib/sesion/ContextoUsuario";
import { EncabezadoPagina } from "@/components/EncabezadoPagina";
import { BOTON, BOTON_PRIMARIO } from "@/modules/rrhh/ui";

type Tipo = "retiro" | "devolucion" | "encomienda" | "ajuste";
type Dia = { fecha: string; repartidor_id: string; repartidor: string; inicio: number; retiro: number; devolucion: number; encomienda?: number; ajuste: number; entregado: number; fin: number };
type Movimiento = { id: string; repartidor_id: string; repartidor: string; fecha: string; tipo: Tipo; cantidad: number; nota: string | null; origen: "delivery" | "erp"; creado_por_nombre: string | null; creado_at: string };
type Datos = { dias: Dia[]; movimientos: Movimiento[]; repartidores: { id: string; nombre: string }[]; falta_receta: boolean; desde: string; hasta: string };

const diaPY = (d = new Date()) => d.toLocaleDateString("en-CA", { timeZone: "America/Asuncion" });
const sumar = (f: string, n: number) => diaPY(new Date(Date.parse(`${f}T12:00:00-03:00`) + n * 86_400_000));
const fechaLarga = (f: string) => {
  const t = new Date(`${f}T12:00:00-03:00`).toLocaleDateString("es-PY", { weekday: "short", day: "2-digit", month: "2-digit" });
  return t.charAt(0).toUpperCase() + t.slice(1);
};
const hora = (iso: string) => new Date(iso).toLocaleTimeString("es-PY", { timeZone: "America/Asuncion", hour: "2-digit", minute: "2-digit", hour12: false });
const TIPOS: Record<Tipo, { texto: string; clase: string }> = {
  retiro: { texto: "Retiró", clase: "bg-sky-50 text-sky-800 ring-sky-200" },
  devolucion: { texto: "Devolvió", clase: "bg-emerald-50 text-emerald-800 ring-emerald-200" },
  encomienda: { texto: "Encomienda", clase: "bg-violet-50 text-violet-800 ring-violet-200" },
  ajuste: { texto: "Ajuste", clase: "bg-amber-50 text-amber-800 ring-amber-200" },
};
const CAMPO = "h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none focus:border-slate-400";

export default function RetirosDelivery() {
  const activa = useFuncion("pedidos");
  const hoy = diaPY();
  const [desde, setDesde] = useState(sumar(hoy, -6));
  const [hasta, setHasta] = useState(hoy);
  const [repartidor, setRepartidor] = useState("");
  const [datos, setDatos] = useState<Datos | null>(null);
  const [error, setError] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    try {
      const q = new URLSearchParams({ desde, hasta, ...(repartidor ? { repartidor } : {}) });
      setDatos(await apiFetch<Datos>(`/api/pedidos-mostrador/whatsapp/retiros?${q}`));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [desde, hasta, repartidor]);
  useEffect(() => {
    if (!activa) return;
    void cargar();
    const id = setInterval(() => { if (document.visibilityState === "visible") void cargar(); }, 30_000);
    return () => clearInterval(id);
  }, [activa, cargar]);

  const atajos = [
    { t: "Hoy", d: hoy, h: hoy },
    { t: "Ayer", d: sumar(hoy, -1), h: sumar(hoy, -1) },
    { t: "Últimos 7 días", d: sumar(hoy, -6), h: hoy },
    { t: "Este mes", d: `${hoy.slice(0, 8)}01`, h: hoy },
  ];
  // Lo que tiene cada delivery en mano ahora (el último día de cada uno, si es hoy).
  const enMano = useMemo(() => {
    const m = new Map<string, Dia>();
    for (const d of datos?.dias ?? []) if (d.fecha === hoy && !m.has(d.repartidor_id)) m.set(d.repartidor_id, d);
    return [...m.values()];
  }, [datos, hoy]);
  const totales = useMemo(() => (datos?.dias ?? []).reduce((a, d) => ({ retiro: a.retiro + d.retiro, devolucion: a.devolucion + d.devolucion, encomienda: a.encomienda + (d.encomienda ?? 0), entregado: a.entregado + d.entregado }), { retiro: 0, devolucion: 0, encomienda: 0, entregado: 0 }), [datos]);

  return (
    <div className="flex flex-col gap-4">
      <EncabezadoPagina
        kicker="Caja"
        titulo="Retiros del delivery"
        subtitulo="Cuánto retira cada delivery del local, cuánto entrega y cuánto le queda en mano para el día siguiente. Él anota sus retiros desde su página; acá los ves y los corregís."
        volver={{ href: "/caja/panel", label: "Caja" }}
      />

      {datos?.falta_receta ? (
        <p className="flex items-center gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900"><TriangleAlert className="h-4 w-4 shrink-0" /> Falta correr la receta 206 (retiros del delivery) en la base.</p>
      ) : null}
      {error ? <p className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p> : null}

      {/* En mano ahora, por delivery. */}
      {enMano.length ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {enMano.map((d) => (
            <div key={d.repartidor_id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <p className="text-xs font-bold uppercase tracking-[0.12em] text-slate-500">{d.repartidor} · hoy</p>
              <p className="mt-1 text-3xl font-extrabold tabular-nums text-slate-900">{d.fin} <span className="text-base font-semibold text-slate-500">en mano</span></p>
              <p className="mt-1 text-xs text-slate-500">Arrancó con {d.inicio} · retiró {d.retiro} · entregó {d.entregado}{d.devolucion ? ` · devolvió ${d.devolucion}` : ""}{d.encomienda ? ` · encomiendas ${d.encomienda}` : ""}{d.ajuste ? ` · ajuste ${d.ajuste > 0 ? "+" : ""}${d.ajuste}` : ""}</p>
            </div>
          ))}
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[1fr_22rem]">
        <div className="flex min-w-0 flex-col gap-4">
          {/* Filtros */}
          <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-white p-2 shadow-sm">
            {atajos.map((a) => (
              <button key={a.t} type="button" onClick={() => { setDesde(a.d); setHasta(a.h); }}
                className={`min-h-9 rounded-xl px-3 text-sm font-medium ${desde === a.d && hasta === a.h ? "bg-[var(--brand)] text-white" : "text-slate-700 hover:bg-slate-100"}`}>{a.t}</button>
            ))}
            <input type="date" value={desde} max={hasta} onChange={(e) => e.target.value && setDesde(e.target.value)} className={`${CAMPO} h-9`} aria-label="Desde" />
            <span className="text-sm text-slate-400">a</span>
            <input type="date" value={hasta} min={desde} max={hoy} onChange={(e) => e.target.value && setHasta(e.target.value)} className={`${CAMPO} h-9`} aria-label="Hasta" />
            {(datos?.repartidores.length ?? 0) > 1 ? (
              <select value={repartidor} onChange={(e) => setRepartidor(e.target.value)} className={`${CAMPO} h-9`} aria-label="Delivery">
                <option value="">Todos los deliverys</option>
                {datos!.repartidores.map((r) => <option key={r.id} value={r.id}>{r.nombre}</option>)}
              </select>
            ) : null}
            <button type="button" className={`${BOTON} ml-auto`} onClick={() => void cargar()} title="Actualizar"><RotateCw className="h-4 w-4" /></button>
          </div>

          {/* Día por día */}
          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
              <h2 className="text-sm font-bold text-slate-900">Día por día</h2>
              <p className="text-xs text-slate-500">Retiró {totales.retiro} · entregó {totales.entregado}{totales.devolucion ? ` · devolvió ${totales.devolucion}` : ""}{totales.encomienda ? ` · encomiendas ${totales.encomienda}` : ""}</p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[40rem] text-sm">
                <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-4 py-2">Fecha</th><th className="px-3 py-2">Delivery</th>
                    <th className="px-3 py-2 text-right">Arrancó con</th><th className="px-3 py-2 text-right">Retiró</th>
                    <th className="px-3 py-2 text-right">Devolvió</th><th className="px-3 py-2 text-right">Encomiendas</th><th className="px-3 py-2 text-right">Ajuste</th>
                    <th className="px-3 py-2 text-right">Entregó</th><th className="px-4 py-2 text-right">Le quedó</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(datos?.dias ?? []).map((d) => (
                    <tr key={`${d.fecha}-${d.repartidor_id}`} className="tabular-nums">
                      <td className="px-4 py-2.5 font-medium text-slate-900">{fechaLarga(d.fecha)}</td>
                      <td className="px-3 py-2.5 text-slate-700">{d.repartidor}</td>
                      <td className="px-3 py-2.5 text-right text-slate-500">{d.inicio}</td>
                      <td className="px-3 py-2.5 text-right font-semibold text-slate-900">{d.retiro || "—"}</td>
                      <td className="px-3 py-2.5 text-right text-slate-700">{d.devolucion || "—"}</td>
                      <td className="px-3 py-2.5 text-right text-slate-700">{d.encomienda || "—"}</td>
                      <td className="px-3 py-2.5 text-right text-slate-700">{d.ajuste ? `${d.ajuste > 0 ? "+" : ""}${d.ajuste}` : "—"}</td>
                      <td className="px-3 py-2.5 text-right text-slate-700">{d.entregado || "—"}</td>
                      <td className={`px-4 py-2.5 text-right font-bold ${d.fin < 0 ? "text-rose-600" : "text-slate-900"}`}>{d.fin}</td>
                    </tr>
                  ))}
                  {datos && !datos.dias.length ? (
                    <tr><td colSpan={9} className="px-4 py-8 text-center text-sm text-slate-400">Sin retiros anotados en estas fechas.</td></tr>
                  ) : null}
                </tbody>
              </table>
            </div>
            <p className="border-t border-slate-100 px-4 py-2 text-[11px] text-slate-400">
              Le quedó = arrancó con + retiró − devolvió ± ajuste − entregó. Lo entregado sale de las entregas que marcó en su página. En rojo: entregó más de lo que tenía anotado (falta anotar un retiro).
            </p>
          </section>

          {/* Movimientos */}
          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <h2 className="border-b border-slate-100 px-4 py-3 text-sm font-bold text-slate-900">Movimientos</h2>
            <ul className="divide-y divide-slate-100">
              {(datos?.movimientos ?? []).map((m) => (
                <li key={m.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                  <span className={`w-24 shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-center text-xs font-semibold ring-1 ${TIPOS[m.tipo].clase}`}>{TIPOS[m.tipo].texto}</span>
                  <span className="w-12 shrink-0 text-right text-base font-bold tabular-nums text-slate-900">{m.tipo === "ajuste" && m.cantidad > 0 ? "+" : ""}{m.cantidad}</span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-slate-800">{m.repartidor}{m.nota ? <span className="text-slate-500"> · {m.nota}</span> : null}</p>
                    <p className="text-xs text-slate-500">{fechaLarga(m.fecha)} · {hora(m.creado_at)} · {m.origen === "delivery" ? "desde su página" : `cargado por ${m.creado_por_nombre ?? "la tienda"}`}</p>
                  </div>
                  <button type="button" title="Borrar (cargado por error)" aria-label="Borrar movimiento"
                    onClick={async () => {
                      if (!confirm(`¿Borrar "${TIPOS[m.tipo].texto} ${m.cantidad}" de ${m.repartidor}?`)) return;
                      try { await apiFetch(`/api/pedidos-mostrador/whatsapp/retiros?id=${m.id}`, { method: "DELETE" }); await cargar(); } catch (e) { setError((e as Error).message); }
                    }}
                    className="rounded-lg p-2 text-slate-400 hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-4 w-4" /></button>
                </li>
              ))}
              {datos && !datos.movimientos.length ? <li className="px-4 py-8 text-center text-sm text-slate-400">Sin movimientos en estas fechas.</li> : null}
            </ul>
          </section>
        </div>

        <NuevoMovimiento repartidores={datos?.repartidores ?? []} hoy={hoy} onListo={cargar} />
      </div>
    </div>
  );
}

/** Cargar un movimiento desde la tienda: un retiro que el delivery no anotó, una devolución o un ajuste por conteo. */
function NuevoMovimiento({ repartidores, hoy, onListo }: { repartidores: { id: string; nombre: string }[]; hoy: string; onListo: () => Promise<void> }) {
  const [rep, setRep] = useState("");
  const [tipo, setTipo] = useState<Tipo>("retiro");
  const [cantidad, setCantidad] = useState("");
  const [fecha, setFecha] = useState(hoy);
  const [nota, setNota] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ t: string; ok: boolean } | null>(null);
  const elegido = rep || repartidores[0]?.id || "";
  const n = Number(cantidad);
  const valido = !!elegido && Number.isInteger(n) && n !== 0 && (tipo === "ajuste" || n > 0);
  const opciones: { id: Tipo; t: string; icono: typeof Package; ayuda: string }[] = [
    { id: "retiro", t: "Retiro", icono: ArrowUpFromLine, ayuda: "Se llevó productos del local." },
    { id: "devolucion", t: "Devolución", icono: ArrowDownToLine, ayuda: "Trajo productos de vuelta al local." },
    { id: "encomienda", t: "Encomienda", icono: Package, ayuda: "Llevó productos a la transportadora como encomienda (salen de lo que tiene en mano)." },
    { id: "ajuste", t: "Ajuste", icono: Scale, ayuda: "Corrección por conteo: + si tiene más, − si tiene menos." },
  ];
  return (
    <section className="h-fit rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <h2 className="text-sm font-bold text-slate-900">Anotar un movimiento</h2>
      <div className="mt-3 flex flex-col gap-3">
        {repartidores.length > 1 ? (
          <select value={elegido} onChange={(e) => setRep(e.target.value)} className={CAMPO} aria-label="Delivery">
            {repartidores.map((r) => <option key={r.id} value={r.id}>{r.nombre}</option>)}
          </select>
        ) : repartidores.length ? <p className="text-sm text-slate-600">Delivery: <b>{repartidores[0].nombre}</b></p> : <p className="text-sm text-slate-400">No hay deliverys cargados.</p>}
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
          {opciones.map((o) => (
            <button key={o.id} type="button" onClick={() => setTipo(o.id)}
              className={`flex flex-col items-center gap-1 rounded-xl border px-2 py-2 text-xs font-semibold ${tipo === o.id ? "border-[var(--brand)] bg-[color-mix(in_srgb,var(--brand)_10%,white)] text-[var(--brand)]" : "border-slate-200 text-slate-600 hover:bg-slate-50"}`}>
              <o.icono className="h-4 w-4" /> {o.t}
            </button>
          ))}
        </div>
        <p className="-mt-1 text-xs text-slate-500">{opciones.find((o) => o.id === tipo)!.ayuda}</p>
        <div className="grid grid-cols-2 gap-2">
          <input inputMode="numeric" value={cantidad} onChange={(e) => setCantidad(e.target.value.replace(tipo === "ajuste" ? /[^\d-]/g : /\D/g, ""))} placeholder="Cantidad" className={CAMPO} aria-label="Cantidad" />
          <input type="date" value={fecha} max={hoy} onChange={(e) => e.target.value && setFecha(e.target.value)} className={CAMPO} aria-label="Fecha" />
        </div>
        <input value={nota} onChange={(e) => setNota(e.target.value)} maxLength={300} placeholder="Nota (opcional)" className={CAMPO} />
        {msg ? <p className={`text-sm ${msg.ok ? "text-emerald-700" : "text-rose-700"}`}>{msg.t}</p> : null}
        <button type="button" disabled={!valido || busy} className={BOTON_PRIMARIO}
          onClick={async () => {
            setBusy(true);
            setMsg(null);
            try {
              await apiFetch("/api/pedidos-mostrador/whatsapp/retiros", { method: "POST", body: JSON.stringify({ repartidor_id: elegido, tipo, cantidad: n, nota: nota.trim() || null, fecha }) });
              setCantidad("");
              setNota("");
              setMsg({ t: "Guardado.", ok: true });
              await onListo();
            } catch (e) {
              setMsg({ t: (e as Error).message, ok: false });
            } finally {
              setBusy(false);
            }
          }}>
          <Package className="h-4 w-4" /> Guardar
        </button>
      </div>
    </section>
  );
}
