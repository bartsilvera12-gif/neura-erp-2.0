"use client";

/**
 * Resumen por día del WhatsApp de ventas: cuántos chats cayeron, cuántas ventas se pagaron y la conversión
 * de cada día, con el Excel para descargar. Como ventana (Caja › Pedidos de WhatsApp) o como pantalla
 * propia (Caja › Resumen WhatsApp, /caja/resumen-whatsapp).
 */
import { useCallback, useEffect, useState } from "react";
import { BarChart3, Download, FileText, Loader2, X } from "lucide-react";
import { CapaModal, ALTO_MAX_MODAL } from "@/components/CapaModal";
import { apiFetch } from "@/lib/api/client-fetch";
import { descargarArchivo } from "@/lib/api/client-blob";
import { BOTON } from "@/modules/rrhh/ui";

type Dia = { fecha: string; chats: number; nuevos: number; mensajes: number; pedidos: number; ventas: number; monto: number; conversion: number | null };

const COLOR_CHATS = "#cbd5e1";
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

/**
 * Chats y ventas por día, del más viejo al más nuevo. Cada día es un grupo de dos columnas anchas con su
 * número arriba; abajo el día y la conversión. Las ventas son pocas al lado de los chats: el número arriba
 * de cada barra es lo que se lee, no la altura.
 */
function Grafico({ dias }: { dias: Dia[] }) {
  const orden = [...dias].reverse();
  const max = Math.max(1, ...orden.map((d) => d.chats));
  const ALTO = 170;
  const h = (v: number) => (v ? Math.max(4, (v / max) * ALTO) : 0);
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold text-slate-900">Chats y ventas por día</p>
        <div className="flex items-center gap-4 text-xs text-slate-600">
          <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: COLOR_CHATS }} /> Chats</span>
          <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: COLOR_VENTAS }} /> Ventas</span>
        </div>
      </div>
      <div className="relative">
        {/* Líneas guía */}
        {[1, 0.5].map((f) => (
          <div key={f} className="pointer-events-none absolute inset-x-0 border-t border-dashed border-slate-100" style={{ bottom: 22 + f * ALTO }} />
        ))}
        <div className="relative flex items-end gap-2 sm:gap-3" style={{ height: ALTO + 22 }}>
          {orden.map((d) => (
            <div key={d.fecha} className="group flex min-w-0 flex-1 flex-col items-center justify-end">
              <div className="flex w-full items-end justify-center gap-1">
                <div className="flex w-1/2 max-w-[34px] flex-col items-center justify-end">
                  <span className="mb-1 text-[11px] font-semibold tabular-nums text-slate-500">{d.chats || ""}</span>
                  <div className="w-full rounded-t-md transition group-hover:opacity-90" style={{ height: h(d.chats), background: COLOR_CHATS }} />
                </div>
                <div className="flex w-1/2 max-w-[34px] flex-col items-center justify-end">
                  <span className="mb-1 text-[11px] font-bold tabular-nums" style={{ color: COLOR_VENTAS }}>{d.ventas || ""}</span>
                  <div className="w-full rounded-t-md transition group-hover:opacity-90" style={{ height: h(d.ventas), background: COLOR_VENTAS }} />
                </div>
              </div>
              <div className="h-[22px] w-full border-t border-slate-200" />
            </div>
          ))}
        </div>
      </div>
      <div className="flex gap-2 sm:gap-3">
        {orden.map((d) => (
          <div key={d.fecha} className="min-w-0 flex-1 text-center">
            <p className="truncate text-xs font-medium capitalize text-slate-700">{etiquetaDia(d.fecha, orden.length <= 14)}</p>
            <p className="text-[11px] tabular-nums text-slate-400">{d.chats ? pct(d.conversion) : "—"}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

export function ResumenDiario({ onClose, enPagina }: { onClose?: () => void; enPagina?: boolean }) {
  const [n, setN] = useState(7);
  // Día elegido en la tabla (por defecto, hoy): abajo se listan sus ventas con el comprobante.
  const [dia, setDia] = useState<string | null>(null);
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
  const diaSel = dia ?? hoy?.fecha ?? null;
  const tot = (dias ?? []).reduce((a, d) => ({ chats: a.chats + d.chats, ventas: a.ventas + d.ventas, monto: a.monto + d.monto }), { chats: 0, ventas: 0, monto: 0 });

  const envolver = (hijos: React.ReactNode) => enPagina
    ? <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">{hijos}</div>
    : (
      <CapaModal onClose={onClose ?? (() => {})}>
        <div className={`w-full max-w-5xl ${ALTO_MAX_MODAL} space-y-4 overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl`} onClick={(e) => e.stopPropagation()}>{hijos}</div>
      </CapaModal>
    );

  return envolver(
      <>
        {enPagina ? null : (
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="flex items-center gap-2 text-base font-bold text-slate-900"><BarChart3 className="h-5 w-5 text-[var(--brand)]" /> Resumen por día</p>
            <p className="mt-0.5 text-sm text-slate-500">Cuántos chats cayeron, cuántas ventas se pagaron y la conversión de cada día (ventas ÷ chats).</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-full p-1 text-slate-400 hover:text-slate-700" aria-label="Cerrar"><X className="h-5 w-5" /></button>
        </div>
        )}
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
                    <tr key={d.fecha} onClick={() => setDia(d.fecha)}
                      className={`cursor-pointer hover:bg-slate-50 ${d.chats || d.ventas ? "" : "text-slate-400"} ${diaSel === d.fecha ? "bg-[color-mix(in_srgb,var(--brand)_8%,white)]" : ""}`}>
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
            {diaSel ? <VentasDelDia fecha={diaSel} /> : null}
            <p className="text-xs text-slate-500">
              Tocá un día de la tabla para ver quién compró. <b>Chats</b>: conversaciones donde el cliente escribió ese día. <b>Nuevos</b>: los que escribieron por primera vez.
              {" "}<b>Ventas</b>: pedidos pagados ese día (comprobante verificado o aprobado a mano, o ya en caja). <b>Conversión</b>: ventas ÷ chats.
            </p>
          </>
        ) : null}
      </>,
  );
}

type Venta = {
  pedido_id: string; etiqueta: string; cliente: string; telefono: string; total: number; pagado_at: string; entrega: string;
  aprobado_a_mano: boolean; comprobante_url: string | null; comprobante_es_pdf: boolean;
  /** Todas las fotos o PDF que mandó para pagar (la última primero). */
  comprobantes?: { url: string; es_pdf: boolean; descargar?: string }[];
  ciudad?: string; tipo_entrega?: string;
  cantidad?: number; estado_entrega?: string; conversacion_id?: string | null;
};
const POR_PAGINA = 50;
/** Color de la etiqueta de entrega. */
const COLOR_ENTREGA: Record<string, string> = {
  "Entregado": "bg-emerald-100 text-emerald-800", "Despachada": "bg-emerald-100 text-emerald-800", "Cobrado": "bg-emerald-100 text-emerald-800",
  "En reparto": "bg-blue-100 text-blue-800", "En caja": "bg-sky-100 text-sky-800",
  "Por preparar": "bg-violet-100 text-violet-800", "Por despachar": "bg-amber-100 text-amber-800",
  "Sin ubicación": "bg-cyan-100 text-cyan-800", "No entregado": "bg-rose-100 text-rose-700",
};
const fotosDe = (v: Venta): { url: string; es_pdf: boolean; descargar?: string }[] =>
  v.comprobantes?.length ? v.comprobantes : v.comprobante_url ? [{ url: v.comprobante_url, es_pdf: v.comprobante_es_pdf }] : [];

/** Quién compró ese día (o en un rango), con su comprobante al lado; con atajos, desde/hasta y búsqueda. */
function VentasDelDia({ fecha }: { fecha: string }) {
  const hoyPY = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Asuncion" });
  const masDias = (f: string, n: number) => new Date(Date.parse(`${f}T12:00:00-03:00`) + n * 86_400_000).toLocaleDateString("en-CA", { timeZone: "America/Asuncion" });
  const [desde, setDesde] = useState(fecha);
  const [hasta, setHasta] = useState(fecha);
  const [buscar, setBuscar] = useState("");
  // Tocar un día en la tabla de arriba elige ese día.
  useEffect(() => { setDesde(fecha); setHasta(fecha); }, [fecha]);
  const [ventas, setVentas] = useState<Venta[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [grande, setGrande] = useState<Venta | null>(null);
  const [pagina, setPagina] = useState(0);
  const [bajando, setBajando] = useState(false);
  useEffect(() => { setPagina(0); }, [desde, hasta, buscar]);
  async function excel() {
    setBajando(true);
    try {
      await descargarArchivo(`/api/pedidos-mostrador/whatsapp/resumen?ventas=${desde}&hasta=${hasta < desde ? desde : hasta}&excel=1`, `Ventas_whatsapp_${desde}${hasta !== desde ? `_al_${hasta}` : ""}.xlsx`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBajando(false);
    }
  }
  useEffect(() => {
    let vivo = true;
    setVentas(null);
    setError(null);
    apiFetch<{ ventas: Venta[] }>(`/api/pedidos-mostrador/whatsapp/resumen?ventas=${desde}&hasta=${hasta < desde ? desde : hasta}`)
      .then((r) => vivo && setVentas(r.ventas))
      .catch((e) => vivo && (setError((e as Error).message), setVentas([])));
    return () => { vivo = false; };
  }, [desde, hasta]);
  const h = hoyPY();
  const ATAJOS = [
    { t: "Hoy", d: h, a: h },
    { t: "Ayer", d: masDias(h, -1), a: masDias(h, -1) },
    { t: "Últimos 7 días", d: masDias(h, -6), a: h },
    { t: "Este mes", d: `${h.slice(0, 8)}01`, a: h },
  ];
  const varios = desde !== hasta;
  const q = buscar.trim().toLowerCase().replace(/\s+/g, "");
  const visibles = (ventas ?? []).filter((v) => !q || `${v.cliente}${v.telefono}${v.etiqueta}`.toLowerCase().replace(/\s+/g, "").includes(q));
  const fechaCorta = (iso: string) => new Date(iso).toLocaleDateString("es-PY", { timeZone: "America/Asuncion", day: "2-digit", month: "2-digit" });
  const hora = (iso: string) => new Date(iso).toLocaleTimeString("es-PY", { timeZone: "America/Asuncion", hour: "2-digit", minute: "2-digit", hour12: false });
  const total = visibles.reduce((a, v) => a + v.total, 0);
  const unidades = visibles.reduce((a, v) => a + (v.cantidad ?? 0), 0);
  const paginas = Math.max(1, Math.ceil(visibles.length / POR_PAGINA));
  const enPagina = visibles.slice(pagina * POR_PAGINA, (pagina + 1) * POR_PAGINA);
  const BORDE = "border-[color-mix(in_srgb,var(--brand)_22%,white)]";
  const montoGs = (n: number) => <>{Math.round(n).toLocaleString("es-PY")} <span className="text-slate-500">₲</span></>;
  return (
    <div className="space-y-4">
      {/* Filtros: atajos, desde / hasta y búsqueda */}
      <div className={`rounded-2xl border bg-white p-4 shadow-sm sm:p-5 ${BORDE}`}>
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex flex-wrap gap-2">
            {ATAJOS.map((x) => (
              <button key={x.t} type="button" onClick={() => { setDesde(x.d); setHasta(x.a); }}
                className={`min-h-11 rounded-xl border px-4 text-sm font-semibold transition ${desde === x.d && hasta === x.a ? "border-[var(--brand)] bg-[var(--brand)] text-white" : "border-[color-mix(in_srgb,var(--brand)_30%,white)] text-[var(--brand)] hover:bg-[color-mix(in_srgb,var(--brand)_6%,white)]"}`}>
                {x.t}
              </button>
            ))}
          </div>
          <span className="hidden h-11 w-px bg-slate-200 lg:block" />
          <label className="block">
            <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-500">Desde</span>
            <input type="date" value={desde} max={h} onChange={(e) => e.target.value && setDesde(e.target.value)} className="mt-1 block min-h-11 rounded-xl border border-slate-200 px-3 text-sm text-slate-700" />
          </label>
          <label className="block">
            <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-500">Hasta</span>
            <input type="date" value={hasta} max={h} min={desde} onChange={(e) => e.target.value && setHasta(e.target.value)} className="mt-1 block min-h-11 rounded-xl border border-slate-200 px-3 text-sm text-slate-700" />
          </label>
          <label className="block min-w-[14rem] flex-1">
            <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-500">Buscar</span>
            <input type="search" value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Nombre, teléfono o número de pedido"
              className="mt-1 block min-h-11 w-full rounded-xl border border-slate-200 px-3 text-sm text-slate-700" />
          </label>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-slate-500">
          Ventas {varios ? `del ${etiquetaDia(desde)} al ${etiquetaDia(hasta)}` : <>del <span className="capitalize">{etiquetaDia(desde, true)}</span></>}
          {visibles.length ? <> · <b className="text-slate-800">{visibles.length} {visibles.length === 1 ? "venta" : "ventas"}</b> · <b className="text-slate-800">{unidades} {unidades === 1 ? "pendrive" : "pendrives"}</b> · <b className="text-slate-800">{gs(total)}</b></> : null}
        </p>
        <button type="button" className={BOTON} onClick={() => void excel()} disabled={bajando || !ventas?.length}>
          {bajando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} Excel de estas ventas
        </button>
        </div>
      </div>

      {error ? <p className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p> : null}

      {/* Páginas (de a 50) */}
      {paginas > 1 ? (
        <div className="flex flex-wrap items-center gap-3 text-sm text-slate-600">
          <span>Mostrando página {pagina + 1} de {paginas} · {visibles.length} ventas · hasta {POR_PAGINA} por página</span>
          <div className="flex gap-2">
            {pagina > 0 ? <button type="button" className={BOTON} onClick={() => setPagina((x) => x - 1)}>← Anterior</button> : null}
            {pagina < paginas - 1 ? <button type="button" className={BOTON} onClick={() => setPagina((x) => x + 1)}>Siguiente →</button> : null}
          </div>
        </div>
      ) : null}

      {/* Quién compró */}
      <div className={`overflow-hidden rounded-2xl border bg-white shadow-sm ${BORDE}`}>
        {!ventas ? (
          <p className="flex items-center gap-2 px-5 py-8 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Cargando…</p>
        ) : !visibles.length ? (
          <p className="px-5 py-8 text-sm text-slate-500">{q ? "Ninguna venta coincide con la búsqueda." : varios ? "En esas fechas no hubo ventas pagadas." : "Ese día no hubo ventas pagadas."}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1080px] text-[14px]">
              <thead className="text-left text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-500">
                <tr className="whitespace-nowrap border-b border-slate-100">
                  <th className="px-4 py-4">N° pedido</th>
                  <th className="px-3 py-4">Fecha</th>
                  <th className="px-3 py-4">Cliente</th>
                  <th className="px-3 py-4">Teléfono</th>
                  <th className="px-3 py-4">Ciudad</th>
                  <th className="px-3 py-4">Tipo</th>
                  <th className="px-3 py-4 text-right">Cantidad</th>
                  <th className="px-3 py-4 text-right">Monto</th>
                  <th className="px-3 py-4">Comprobante</th>
                  <th className="px-3 py-4">Validación</th>
                  <th className="px-3 py-4">Entrega</th>
                  <th className="px-4 py-4">Chat</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {enPagina.map((v) => {
                  const fotos = fotosDe(v);
                  return (
                    <tr key={v.pedido_id} className="align-middle transition hover:bg-slate-50/70">
                      <td className="whitespace-nowrap px-4 py-5 font-bold tabular-nums text-slate-900">{v.etiqueta}</td>
                      <td className="whitespace-nowrap px-3 py-5 tabular-nums text-slate-700">{fechaCorta(v.pagado_at)}<span className="block text-xs text-slate-400">{hora(v.pagado_at)} h</span></td>
                      <td className="px-3 py-5 text-slate-900">{v.cliente}</td>
                      <td className="whitespace-nowrap px-3 py-5 font-mono text-[13px] tabular-nums text-slate-700">{v.telefono || "—"}</td>
                      <td className="px-3 py-5 text-slate-700">{v.ciudad || "—"}</td>
                      <td className="max-w-[150px] px-3 py-5 text-slate-700">{v.tipo_entrega ?? v.entrega}</td>
                      <td className="whitespace-nowrap px-3 py-5 text-right tabular-nums text-slate-900">{v.cantidad ?? "—"}</td>
                      <td className="whitespace-nowrap px-3 py-5 text-right tabular-nums text-slate-900">{montoGs(v.total)}</td>
                      <td className="px-3 py-5">
                        {fotos.length ? (
                          <div className="flex items-center gap-2.5">
                            <button type="button" onClick={() => setGrande(v)} title="Ver" className="relative flex h-12 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-slate-100 ring-1 ring-slate-200 hover:ring-[var(--brand)]">
                              {fotos[0].es_pdf ? <FileText className="h-4 w-4 text-slate-500" /> : (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img src={fotos[0].url} alt="Comprobante" className="h-full w-full object-cover" />
                              )}
                              {fotos.length > 1 ? <span className="absolute right-0 top-0 rounded-bl bg-slate-900 px-1 text-[9px] font-bold text-white">{fotos.length}</span> : null}
                            </button>
                            <div className="flex flex-col gap-0.5 text-xs font-semibold">
                              <button type="button" onClick={() => setGrande(v)} className="text-left text-[var(--brand)] hover:underline">Abrir{fotos.length > 1 ? ` (${fotos.length})` : ""}</button>
                              <span className="flex flex-wrap gap-x-1.5">
                                {fotos.map((f, i) => (
                                  <a key={i} href={f.descargar ?? f.url} download className="text-slate-500 hover:text-slate-900 hover:underline">Descargar{fotos.length > 1 ? ` ${i + 1}` : ""}</a>
                                ))}
                              </span>
                            </div>
                          </div>
                        ) : <span className="text-xs text-slate-400">Sin foto</span>}
                      </td>
                      <td className="px-3 py-5">
                        <span className={`inline-flex items-center whitespace-nowrap rounded-full px-3 py-1 text-xs font-semibold ${v.aprobado_a_mano ? "bg-amber-100 text-amber-800" : "bg-emerald-100 text-emerald-800"}`}>
                          {v.aprobado_a_mano ? "A mano" : "Bot"}
                        </span>
                      </td>
                      <td className="px-3 py-5">
                        {v.estado_entrega ? (
                          <span className={`inline-flex items-center whitespace-nowrap rounded-full px-3 py-1 text-xs font-semibold ${COLOR_ENTREGA[v.estado_entrega] ?? "bg-slate-100 text-slate-700"}`}>{v.estado_entrega}</span>
                        ) : "—"}
                      </td>
                      <td className="px-4 py-5">
                        {v.conversacion_id ? <a href={`/conversaciones?c=${v.conversacion_id}`} className="font-semibold text-[var(--brand)] hover:underline">Abrir</a> : <span className="text-slate-400">—</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {grande && fotosDe(grande).length ? (
        <CapaModal onClose={() => setGrande(null)}>
          <div className={`w-full max-w-lg ${ALTO_MAX_MODAL} space-y-3 overflow-y-auto rounded-2xl bg-white p-4 shadow-2xl`} onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-2">
              <p className="text-sm font-bold text-slate-900">Comprobante · {grande.cliente} · {grande.etiqueta} · {gs(grande.total)}</p>
              <button type="button" onClick={() => setGrande(null)} className="rounded-full p-1 text-slate-400 hover:text-slate-700" aria-label="Cerrar"><X className="h-5 w-5" /></button>
            </div>
            {fotosDe(grande).length > 1 ? <p className="text-xs text-slate-500">Mandó {fotosDe(grande).length} comprobantes (el último primero).</p> : null}
            {fotosDe(grande).map((f, i) => f.es_pdf ? (
              <a key={i} href={f.url} target="_blank" rel="noreferrer" className={BOTON}><FileText className="h-4 w-4" /> Abrir el PDF{fotosDe(grande).length > 1 ? ` ${i + 1}` : ""}</a>
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={i} src={f.url} alt={`Comprobante ${i + 1}`} className="w-full rounded-xl ring-1 ring-slate-200" />
            ))}
          </div>
        </CapaModal>
      ) : null}
    </div>
  );
}
