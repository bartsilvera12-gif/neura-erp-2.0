"use client";

/**
 * Resumen por día del WhatsApp de ventas, en Caja › Pedidos de WhatsApp: cuántos chats cayeron, cuántas
 * ventas se pagaron y la conversión de cada día, con el Excel para descargar.
 */
import { useCallback, useEffect, useState } from "react";
import { BarChart3, Download, Loader2, X } from "lucide-react";
import { CapaModal, ALTO_MAX_MODAL } from "@/components/CapaModal";
import { apiFetch } from "@/lib/api/client-fetch";
import { descargarArchivo } from "@/lib/api/client-blob";
import { BOTON } from "@/modules/rrhh/ui";

type Dia = { fecha: string; chats: number; nuevos: number; mensajes: number; pedidos: number; ventas: number; monto: number; conversion: number | null };

const COLOR_CHATS = "#94a3b8";
const COLOR_VENTAS = "#16a34a";
const gs = (n: number) => `Gs ${Math.round(n).toLocaleString("es-PY")}`;
const pct = (c: number | null) => (c == null ? "—" : `${(c * 100).toLocaleString("es-PY", { maximumFractionDigits: 1 })}%`);
const DIAS_SEM = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
function etiquetaDia(f: string, larga = false) {
  const d = new Date(`${f}T12:00:00-03:00`);
  const [, m, dd] = f.split("-");
  return larga ? `${DIAS_SEM[d.getUTCDay()]} ${dd}/${m}` : `${dd}/${m}`;
}

function Tarjeta({ titulo, valor, detalle, color }: { titulo: string; valor: string; detalle?: string; color?: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3">
      <p className="text-xs font-medium text-slate-500">{titulo}</p>
      <p className="mt-1 text-2xl font-bold tabular-nums" style={{ color: color ?? "#0f172a" }}>{valor}</p>
      {detalle ? <p className="mt-0.5 text-xs text-slate-500">{detalle}</p> : null}
    </div>
  );
}

/** Barras planas: chats (gris) y ventas (verde) por día, del más viejo al más nuevo. */
function Grafico({ dias }: { dias: Dia[] }) {
  const orden = [...dias].reverse();
  const max = Math.max(1, ...orden.map((d) => d.chats));
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3">
      <div className="mb-2 flex items-center gap-4 text-xs text-slate-600">
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: COLOR_CHATS }} /> Chats</span>
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: COLOR_VENTAS }} /> Ventas</span>
      </div>
      <div className="flex h-40 items-end gap-1">
        {orden.map((d) => (
          <div key={d.fecha} className="group relative flex h-full min-w-0 flex-1 flex-col items-center justify-end">
            <div className="flex h-full w-full items-end justify-center gap-px">
              <div className="w-1/2 max-w-3 rounded-t-sm" style={{ height: `${(d.chats / max) * 100}%`, background: COLOR_CHATS }} />
              <div className="w-1/2 max-w-3 rounded-t-sm" style={{ height: `${(d.ventas / max) * 100}%`, background: COLOR_VENTAS }} />
            </div>
            <div className="pointer-events-none absolute bottom-full z-10 mb-1 hidden whitespace-nowrap rounded-lg bg-slate-900 px-2 py-1 text-xs text-white group-hover:block">
              {etiquetaDia(d.fecha, true)} · {d.chats} chats · {d.ventas} ventas · {pct(d.conversion)}
            </div>
          </div>
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[10px] text-slate-400">
        <span>{etiquetaDia(orden[0].fecha)}</span>
        <span>{etiquetaDia(orden[orden.length - 1].fecha)}</span>
      </div>
    </div>
  );
}

export function ResumenDiario({ onClose }: { onClose: () => void }) {
  const [n, setN] = useState(7);
  const [dias, setDias] = useState<Dia[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [bajando, setBajando] = useState(false);

  const cargar = useCallback(async () => {
    setDias(null);
    setError(null);
    try {
      setDias((await apiFetch<{ dias: Dia[] }>(`/api/pedidos-mostrador/whatsapp/resumen?dias=${n}`)).dias);
    } catch (e) {
      setError((e as Error).message);
      setDias([]);
    }
  }, [n]);
  useEffect(() => { void cargar(); }, [cargar]);

  async function excel() {
    setBajando(true);
    try {
      await descargarArchivo(`/api/pedidos-mostrador/whatsapp/resumen?dias=${n}&excel=1`, `Resumen_whatsapp_${n}_dias.xlsx`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBajando(false);
    }
  }

  const hoy = dias?.[0];
  const tot = (dias ?? []).reduce((a, d) => ({ chats: a.chats + d.chats, ventas: a.ventas + d.ventas, monto: a.monto + d.monto }), { chats: 0, ventas: 0, monto: 0 });

  return (
    <CapaModal onClose={onClose}>
      <div className={`w-full max-w-5xl ${ALTO_MAX_MODAL} space-y-4 overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl`} onClick={(e) => e.stopPropagation()}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="flex items-center gap-2 text-base font-bold text-slate-900"><BarChart3 className="h-5 w-5 text-[var(--brand)]" /> Resumen por día</p>
            <p className="mt-0.5 text-sm text-slate-500">Cuántos chats cayeron, cuántas ventas se pagaron y la conversión de cada día (ventas ÷ chats).</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-full p-1 text-slate-400 hover:text-slate-700" aria-label="Cerrar"><X className="h-5 w-5" /></button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {[7, 14, 30].map((x) => (
            <button key={x} type="button" onClick={() => setN(x)}
              className={`rounded-full border px-3 py-1 text-sm ${n === x ? "border-[var(--brand)] bg-[var(--brand)] text-white" : "border-slate-200 text-slate-600 hover:bg-slate-50"}`}>
              {x} días
            </button>
          ))}
          <button type="button" className={`${BOTON} ml-auto`} onClick={() => void excel()} disabled={bajando || !dias?.length}>
            {bajando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} Excel
          </button>
        </div>
        {error ? <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p> : null}
        {!dias ? (
          <p className="flex items-center gap-2 py-10 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Cargando…</p>
        ) : dias.length ? (
          <>
            {hoy ? (
              <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
                <Tarjeta titulo="Chats de hoy" valor={String(hoy.chats)} detalle={`${hoy.nuevos} nuevos · ${hoy.mensajes} mensajes`} />
                <Tarjeta titulo="Ventas de hoy" valor={String(hoy.ventas)} detalle={`${hoy.pedidos} pedidos cargados`} color={COLOR_VENTAS} />
                <Tarjeta titulo="Conversión de hoy" valor={pct(hoy.conversion)} detalle={`En ${n} días: ${pct(tot.chats ? tot.ventas / tot.chats : null)}`} color="var(--brand)" />
                <Tarjeta titulo="Vendido hoy" valor={gs(hoy.monto)} detalle={`En ${n} días: ${gs(tot.monto)}`} />
              </div>
            ) : null}
            <Grafico dias={dias} />
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-left text-xs text-slate-500">
                  <tr>
                    <th className="px-3 py-2">Día</th>
                    <th className="px-3 py-2 text-right">Chats</th>
                    <th className="px-3 py-2 text-right">Nuevos</th>
                    <th className="px-3 py-2 text-right">Mensajes</th>
                    <th className="px-3 py-2 text-right">Pedidos</th>
                    <th className="px-3 py-2 text-right">Ventas</th>
                    <th className="px-3 py-2 text-right">Vendido</th>
                    <th className="px-3 py-2 text-right">Conversión</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {dias.map((d) => (
                    <tr key={d.fecha} className={d.chats || d.ventas ? "" : "text-slate-400"}>
                      <td className="px-3 py-2 font-medium capitalize">{etiquetaDia(d.fecha, true)}</td>
                      <td className="px-3 py-2 text-right">{d.chats}</td>
                      <td className="px-3 py-2 text-right">{d.nuevos}</td>
                      <td className="px-3 py-2 text-right">{d.mensajes}</td>
                      <td className="px-3 py-2 text-right">{d.pedidos}</td>
                      <td className="px-3 py-2 text-right font-semibold" style={{ color: d.ventas ? COLOR_VENTAS : undefined }}>{d.ventas}</td>
                      <td className="px-3 py-2 text-right">{d.monto ? gs(d.monto) : "—"}</td>
                      <td className="px-3 py-2 text-right font-semibold">{pct(d.conversion)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-slate-500">
              <b>Chats</b>: conversaciones donde el cliente escribió ese día. <b>Nuevos</b>: los que escribieron por primera vez.
              {" "}<b>Ventas</b>: pedidos pagados ese día (comprobante verificado o aprobado a mano, o ya en caja). <b>Conversión</b>: ventas ÷ chats.
            </p>
          </>
        ) : null}
      </div>
    </CapaModal>
  );
}
