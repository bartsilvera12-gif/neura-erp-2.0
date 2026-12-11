"use client";

/**
 * /sorteos/pauta — Ventas por pauta (receta 185). Cruza a la gente que escribió desde un anuncio de
 * Meta (Click-to-WhatsApp) con sus compras confirmadas del sorteo:
 *   · solo clics desde que se creó el sorteo,
 *   · de cada persona, su último clic (la venta es del último anuncio que la trajo),
 *   · solo compras hechas después del clic.
 * Arriba el embudo (entraron → compraron → vendido), después una tarjeta por anuncio con el que más
 * vende resaltado, la evolución por día y la lista de compradores. Se actualiza sola cada minuto.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronRight, Megaphone, MessageCircle, RefreshCw, ShoppingBag, Sparkles, Ticket, Wallet } from "lucide-react";
import { apiFetch } from "@/lib/api/client-fetch";
import { EncabezadoPagina } from "@/components/EncabezadoPagina";
import { Select } from "@/components/Select";
import { Columnas, Leyenda, C_MARCA, C_OTROS } from "@/components/graficos/Graficos";
import type { SorteoFila } from "@/modules/sorteos/tipos";
import { BOTON, gs, telefonoLindo } from "@/modules/sorteos/ui";

type Anuncio = { anuncio_id: string; titulo: string | null; desde: string; hasta: string; personas: number; compraron: number; boletas: number; monto: number };
type Dia = { dia: string; entraron: number; compraron: number; boletas: number };
type Comprador = { nombre: string; telefono: string; boletas: number; monto: number; dia: string; anuncio_id: string; titulo: string | null };
type Pauta = {
  desde: string;
  resumen: { personas: number; compraron: number; boletas: number; monto: number };
  por_anuncio: Anuncio[];
  por_dia: Dia[];
  compradores: Comprador[];
};

const num = (n: number) => n.toLocaleString("es-PY");
const pctNum = (a: number, b: number) => (b ? (a / b) * 100 : 0);
const pct = (a: number, b: number) => (b ? `${(Math.round(pctNum(a, b) * 10) / 10).toLocaleString("es-PY")}%` : "—");
const diaCorto = (d: string) => { const [, m, dd] = d.split("-"); return `${dd}/${m}`; };
const nombreAnuncio = (a: { titulo: string | null; anuncio_id: string }) => a.titulo || `Anuncio …${a.anuncio_id.slice(-6)}`;
const iniciales = (n: string) => n.trim().split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase() ?? "").join("") || "?";

function PasoEmbudo({ icono, label, valor, sub, tono }: { icono: ReactNode; label: string; valor: string; sub?: string; tono: string }) {
  return (
    <div className="flex min-w-0 flex-1 items-center gap-3 rounded-2xl bg-white/80 p-4 ring-1 ring-slate-200/70 backdrop-blur">
      <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${tono}`}>{icono}</span>
      <div className="min-w-0">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</p>
        <p className="truncate text-xl font-bold tabular-nums text-slate-900">{valor}</p>
        {sub ? <p className="truncate text-xs text-slate-500">{sub}</p> : null}
      </div>
    </div>
  );
}

const Flecha = () => <ChevronRight className="hidden h-5 w-5 shrink-0 self-center text-slate-300 lg:block" aria-hidden />;

function TarjetaAnuncio({ a, mejor, maxMonto }: { a: Anuncio; mejor: boolean; maxMonto: number }) {
  const conv = pctNum(a.compraron, a.personas);
  return (
    <article className={`relative flex flex-col rounded-2xl border bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] ${mejor ? "border-[var(--brand)] ring-2 ring-[var(--brand)]/15" : "border-slate-200"}`}>
      {mejor ? (
        <span className="absolute -top-2.5 left-4 inline-flex items-center gap-1 rounded-full bg-[var(--brand)] px-2.5 py-0.5 text-[11px] font-semibold text-white shadow-sm">
          <Sparkles className="h-3 w-3" /> El que más vende
        </span>
      ) : null}
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-sky-500 to-indigo-500 text-white"><Megaphone className="h-5 w-5" /></span>
        <div className="min-w-0 flex-1">
          <h3 className="line-clamp-2 text-sm font-semibold text-slate-900" title={nombreAnuncio(a)}>{nombreAnuncio(a)}</h3>
          <p className="text-xs text-slate-500">{a.desde === a.hasta ? diaCorto(a.desde) : `${diaCorto(a.desde)} al ${diaCorto(a.hasta)}`}</p>
        </div>
      </div>

      <p className="mt-4 text-2xl font-bold tabular-nums text-slate-900">{gs(a.monto)}</p>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100" title="Lo vendido comparado con el anuncio que más vendió">
        <span className="block h-full rounded-full bg-[var(--brand)]" style={{ width: `${maxMonto ? Math.max((a.monto / maxMonto) * 100, a.monto ? 3 : 0) : 0}%` }} />
      </div>

      <dl className="mt-4 grid grid-cols-3 gap-2 text-center">
        <div className="rounded-xl bg-slate-50 py-2"><dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Entraron</dt><dd className="text-sm font-semibold tabular-nums text-slate-900">{num(a.personas)}</dd></div>
        <div className="rounded-xl bg-slate-50 py-2"><dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Compraron</dt><dd className="text-sm font-semibold tabular-nums text-slate-900">{num(a.compraron)}</dd></div>
        <div className="rounded-xl bg-slate-50 py-2"><dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Boletas</dt><dd className="text-sm font-semibold tabular-nums text-slate-900">{num(a.boletas)}</dd></div>
      </dl>

      <div className="mt-3 flex items-center gap-2">
        <div className="relative h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
          <span className={`absolute inset-y-0 left-0 rounded-full ${conv >= 20 ? "bg-emerald-500" : conv >= 8 ? "bg-amber-400" : "bg-rose-400"}`} style={{ width: `${Math.min(conv, 100)}%` }} />
        </div>
        <span className="w-24 text-right text-xs font-medium tabular-nums text-slate-600">{pct(a.compraron, a.personas)} compra</span>
      </div>
      <p className="mt-2 truncate text-[11px] text-slate-400">id {a.anuncio_id}</p>
    </article>
  );
}

export default function PautaPage() {
  const [sorteos, setSorteos] = useState<SorteoFila[]>([]);
  const [sorteo, setSorteo] = useState("");
  const [datos, setDatos] = useState<Pauta | null>(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hora, setHora] = useState<Date | null>(null);
  const [verTodos, setVerTodos] = useState(false);
  const pedido = useRef(0);

  useEffect(() => {
    apiFetch<SorteoFila[]>("/api/sorteos")
      .then((l) => {
        setSorteos(l);
        const elegido = l.find((s) => s.estado === "activo") ?? l[0];
        if (elegido) setSorteo(elegido.id);
      })
      .catch((e) => setError((e as Error).message));
  }, []);

  const cargar = useCallback(async () => {
    if (!sorteo) return;
    const n = ++pedido.current;
    setCargando(true);
    try {
      const d = await apiFetch<Pauta>(`/api/sorteos/${sorteo}/pauta`);
      if (n === pedido.current) { setDatos(d); setError(null); setHora(new Date()); }
    } catch (e) {
      if (n === pedido.current) setError((e as Error).message);
    } finally {
      if (n === pedido.current) setCargando(false);
    }
  }, [sorteo]);

  useEffect(() => {
    void cargar();
    const t = setInterval(() => { if (document.visibilityState === "visible") void cargar(); }, 60_000);
    return () => clearInterval(t);
  }, [cargar]);

  const r = datos?.resumen;
  const maxMonto = Math.max(0, ...(datos?.por_anuncio ?? []).map((a) => a.monto));
  const mejorId = maxMonto > 0 ? datos?.por_anuncio.find((a) => a.monto === maxMonto)?.anuncio_id : null;
  const compradores = verTodos ? datos?.compradores ?? [] : (datos?.compradores ?? []).slice(0, 10);

  return (
    <div className="space-y-5 pb-10">
      <EncabezadoPagina titulo="Ventas por pauta" subtitulo="Cuánta gente trae cada anuncio de Meta y cuánta termina comprando." volver={{ href: "/sorteos/panel", label: "Sorteos" }} />

      <div className="flex flex-wrap items-center gap-2">
        <Select chip prefijo="Sorteo" value={sorteo} onChange={(v) => { setDatos(null); setSorteo(v); }} etiqueta="Sorteo"
          options={sorteos.map((s) => [s.id, s.nombre] as [string, string])} />
        <button type="button" className={BOTON} onClick={() => void cargar()} disabled={cargando || !sorteo}>
          <RefreshCw className={`h-4 w-4 ${cargando ? "animate-spin" : ""}`} /> Actualizar
        </button>
        {hora ? (
          <span className="inline-flex items-center gap-1.5 text-xs text-slate-500">
            <span className="relative flex h-2 w-2"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" /><span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" /></span>
            En vivo · {hora.toLocaleTimeString("es-PY", { hour: "2-digit", minute: "2-digit" })}
          </span>
        ) : null}
      </div>

      {error ? <p className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p> : null}
      {!sorteos.length && !error ? <p className="rounded-2xl bg-slate-50 p-6 text-center text-sm text-slate-500">Todavía no hay sorteos.</p> : null}
      {sorteo && !datos && !error ? <div className="h-56 animate-pulse rounded-3xl bg-slate-50" /> : null}

      {datos && r ? (
        <>
          <section className="rounded-3xl bg-gradient-to-br from-[var(--brand-50,#eef7f7)] via-white to-sky-50 p-3 ring-1 ring-slate-200 sm:p-4">
            <div className="flex flex-col gap-2 lg:flex-row">
              <PasoEmbudo icono={<MessageCircle className="h-5 w-5" />} tono="bg-sky-100 text-sky-700" label="Escribieron por anuncio" valor={num(r.personas)} sub={`desde ${new Date(datos.desde).toLocaleDateString("es-PY", { day: "2-digit", month: "2-digit" })}`} />
              <Flecha />
              <PasoEmbudo icono={<ShoppingBag className="h-5 w-5" />} tono="bg-emerald-100 text-emerald-700" label="Compraron" valor={num(r.compraron)} sub={`${pct(r.compraron, r.personas)} de los que escribieron`} />
              <Flecha />
              <PasoEmbudo icono={<Ticket className="h-5 w-5" />} tono="bg-amber-100 text-amber-700" label="Boletas" valor={num(r.boletas)} sub={r.compraron ? `${(Math.round((r.boletas / r.compraron) * 10) / 10).toLocaleString("es-PY")} por comprador` : undefined} />
              <Flecha />
              <PasoEmbudo icono={<Wallet className="h-5 w-5" />} tono="bg-[var(--brand)] text-white" label="Vendido" valor={gs(r.monto)} />
            </div>
          </section>

          {r.personas === 0 ? (
            <div className="flex flex-col items-center gap-3 rounded-3xl border border-dashed border-slate-300 bg-white p-12 text-center">
              <span className="flex h-14 w-14 items-center justify-center rounded-full bg-sky-50"><Megaphone className="h-7 w-7 text-sky-500" /></span>
              <p className="font-semibold text-slate-800">Todavía nadie escribió desde un anuncio en este sorteo</p>
              <p className="max-w-md text-sm text-slate-500">Se cuentan los mensajes que llegan por WhatsApp desde anuncios de Meta con el botón “Enviar mensaje”. Hace falta el canal oficial (Meta o YCloud): por QR el anuncio no llega.</p>
            </div>
          ) : (
            <>
              <section>
                <h2 className="mb-3 text-sm font-semibold text-slate-900">Anuncios</h2>
                <div className="grid gap-4 pt-2 sm:grid-cols-2 xl:grid-cols-3">
                  {datos.por_anuncio.map((a) => <TarjetaAnuncio key={a.anuncio_id} a={a} mejor={a.anuncio_id === mejorId} maxMonto={maxMonto} />)}
                </div>
              </section>

              <div className="grid gap-4 xl:grid-cols-5">
                <section className="rounded-3xl border border-slate-200 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] xl:col-span-3">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold text-slate-900">Día a día</h2>
                    <Leyenda items={[{ color: C_OTROS, label: "Escribieron y no compraron" }, { color: C_MARCA, label: "Compraron" }]} />
                  </div>
                  <Columnas
                    datos={datos.por_dia.map((d) => ({ x: d.dia, valores: [d.entraron - d.compraron, d.compraron] }))}
                    series={[{ label: "No compraron", color: C_OTROS }, { label: "Compraron", color: C_MARCA }]}
                    etiquetaX={diaCorto}
                    fmt={num}
                    ariaLabel="Personas que escribieron por anuncio y compraron, por día"
                  />
                </section>

                <section className="rounded-3xl border border-slate-200 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] xl:col-span-2">
                  <h2 className="border-b border-slate-100 px-4 py-3 text-sm font-semibold text-slate-900">Compradores que vinieron por anuncio</h2>
                  {!datos.compradores.length ? <p className="p-8 text-center text-sm text-slate-400">Todavía nadie de la pauta compró.</p> : (
                    <ul className="divide-y divide-slate-100">
                      {compradores.map((c) => (
                        <li key={c.telefono} className="flex items-center gap-3 px-4 py-2.5">
                          <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--brand-50,#eef7f7)] text-xs font-bold text-[var(--brand)]">{iniciales(c.nombre)}</span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium text-slate-900">{c.nombre}</p>
                            <p className="truncate text-xs text-slate-500">{telefonoLindo(`0${c.telefono}`)} · {nombreAnuncio(c)}</p>
                          </div>
                          <div className="shrink-0 text-right">
                            <p className="text-sm font-semibold tabular-nums text-slate-900">{num(c.boletas)} bol.</p>
                            <p className="text-xs tabular-nums text-slate-500">{gs(c.monto)}</p>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                  {datos.compradores.length > 10 ? (
                    <button type="button" className="w-full border-t border-slate-100 py-2.5 text-sm font-semibold text-[var(--brand)] hover:bg-slate-50" onClick={() => setVerTodos((v) => !v)}>
                      {verTodos ? "Ver menos" : `Ver los ${num(datos.compradores.length)}`}
                    </button>
                  ) : null}
                </section>
              </div>
            </>
          )}
        </>
      ) : null}
    </div>
  );
}
