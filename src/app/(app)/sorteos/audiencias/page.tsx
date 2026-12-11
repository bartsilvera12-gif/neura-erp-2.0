"use client";

/**
 * /sorteos/audiencias — Audiencias (receta 187): armar listas de personas por lo que hicieron
 * (escribieron, compraron, no pagaron…) en un período y en uno o más sorteos, verlas al instante y
 * bajarlas en Excel (o usarlas en una campaña). La cuenta se actualiza sola al cambiar un filtro.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import {
  BadgeCheck, CalendarRange, ChevronDown, Clock, Download, FileClock, History, Loader2, Megaphone, MessageCircle,
  MessageCircleOff, Phone, Ticket, UserPlus, Users, UserX,
} from "lucide-react";
import { apiFetch } from "@/lib/api/client-fetch";
import { descargarArchivoPost } from "@/lib/api/client-blob";
import { EncabezadoPagina } from "@/components/EncabezadoPagina";
import type { SorteoFila } from "@/modules/sorteos/tipos";
import { BOTON, BOTON_PRIMARIO, INPUT, telefonoLindo } from "@/modules/sorteos/ui";
import { iniciales } from "@/modules/sorteos/Podio";
import {
  CLAVE_AUDIENCIA, telefonosDeTexto, type FiltrosAudiencia, type Periodo, type ResultadoAudiencia, type TipoAudiencia,
} from "@/modules/sorteos/audiencias";

const TIPOS: { id: TipoAudiencia; titulo: string; texto: string; icono: ReactNode; tono: string }[] = [
  { id: "compraron", titulo: "Compraron", texto: "Compras confirmadas", icono: <BadgeCheck className="h-5 w-5" />, tono: "bg-emerald-100 text-emerald-700" },
  { id: "escribieron", titulo: "Escribieron", texto: "Mandaron un mensaje por WhatsApp", icono: <MessageCircle className="h-5 w-5" />, tono: "bg-sky-100 text-sky-700" },
  { id: "no_compraron", titulo: "Escribieron y no compraron", texto: "Consultaron pero no compraron", icono: <MessageCircleOff className="h-5 w-5" />, tono: "bg-amber-100 text-amber-700" },
  { id: "no_pagaron", titulo: "Reservaron y no pagaron", texto: "Eligieron boletas y no mandaron el pago", icono: <UserX className="h-5 w-5" />, tono: "bg-rose-100 text-rose-700" },
  { id: "en_revision", titulo: "Comprobante por revisar", texto: "Mandaron el pago y falta confirmarlo", icono: <FileClock className="h-5 w-5" />, tono: "bg-violet-100 text-violet-700" },
  { id: "compraron_antes", titulo: "Compraron en otro sorteo", texto: "Clientes de antes que todavía no compraron en este", icono: <History className="h-5 w-5" />, tono: "bg-indigo-100 text-indigo-700" },
  { id: "anuncio", titulo: "Vinieron por anuncio", texto: "Escribieron desde un anuncio de Meta", icono: <Megaphone className="h-5 w-5" />, tono: "bg-fuchsia-100 text-fuchsia-700" },
];

const PERIODOS: [Periodo, string][] = [["hoy", "Hoy"], ["ayer", "Ayer"], ["7", "7 días"], ["30", "30 días"], ["todo", "Todo"], ["personalizado", "Elegir fechas"]];
const TIPOS_CON_BOLETAS: TipoAudiencia[] = ["compraron", "en_revision", "compraron_antes"];
const num = (n: number) => n.toLocaleString("es-PY");

function Chip({ activo, onClick, children }: { activo: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={activo}
      className={`inline-flex min-h-10 items-center gap-1.5 rounded-full px-4 text-sm font-medium ring-1 transition-colors ${activo ? "bg-[var(--brand)] text-white ring-[var(--brand)]" : "bg-white text-slate-700 ring-slate-200 hover:ring-[var(--brand)]"}`}>
      {children}
    </button>
  );
}

function Paso({ n, titulo, ayuda, children }: { n: number; titulo: string; ayuda?: string; children: ReactNode }) {
  return (
    <section className="rounded-3xl border border-slate-200 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:p-5">
      <div className="mb-3 flex items-start gap-3">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--brand)] text-xs font-bold text-white">{n}</span>
        <div>
          <h2 className="text-[15px] font-semibold text-slate-900">{titulo}</h2>
          {ayuda ? <p className="text-xs text-slate-500">{ayuda}</p> : null}
        </div>
      </div>
      {children}
    </section>
  );
}

export default function AudienciasPage() {
  const [sorteos, setSorteos] = useState<SorteoFila[]>([]);
  const [tipos, setTipos] = useState<TipoAudiencia[]>(["compraron"]);
  const [periodo, setPeriodo] = useState<Periodo>("30");
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");
  const [horaDesde, setHoraDesde] = useState("");
  const [horaHasta, setHoraHasta] = useState("");
  const [verHoras, setVerHoras] = useState(false);
  const [elegidos, setElegidos] = useState<string[]>([]);
  const [anteriores, setAnteriores] = useState<string[]>([]);
  const [masFiltros, setMasFiltros] = useState(false);
  const [bmin, setBmin] = useState("");
  const [bmax, setBmax] = useState("");
  const [excluir, setExcluir] = useState("");
  const [agregar, setAgregar] = useState("");
  const [res, setRes] = useState<ResultadoAudiencia | null>(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [bajando, setBajando] = useState(false);
  const pedido = useRef(0);
  const router = useRouter();

  useEffect(() => {
    apiFetch<SorteoFila[]>("/api/sorteos").then((l) => {
      setSorteos(l);
      const activo = l.find((s) => s.estado === "activo");
      if (activo) setElegidos([activo.id]);
    }).catch(() => setSorteos([]));
  }, []);

  const conAntes = tipos.includes("compraron_antes");
  const conBoletas = tipos.some((t) => TIPOS_CON_BOLETAS.includes(t));

  const filtros: FiltrosAudiencia | null = useMemo(() => {
    if (!tipos.length) return null;
    if (periodo === "personalizado" && !desde) return null;
    return {
      tipos, periodo,
      desde: periodo === "personalizado" ? desde : null,
      hasta: periodo === "personalizado" ? hasta || desde : null,
      hora_desde: verHoras && horaDesde ? horaDesde : null,
      hora_hasta: verHoras && horaHasta ? horaHasta : null,
      sorteos: elegidos,
      sorteos_anteriores: conAntes ? anteriores : [],
      boletas_min: conBoletas && bmin !== "" ? Number(bmin) : null,
      boletas_max: conBoletas && bmax !== "" ? Number(bmax) : null,
      excluir: telefonosDeTexto(excluir),
      agregar: telefonosDeTexto(agregar),
      excluir_campana_horas: null,
    };
  }, [tipos, periodo, desde, hasta, verHoras, horaDesde, horaHasta, elegidos, anteriores, conAntes, conBoletas, bmin, bmax, excluir, agregar]);

  useEffect(() => {
    if (!filtros) { setRes(null); return; }
    if (conAntes && (!anteriores.length || !elegidos.length)) { setRes(null); setError(null); return; }
    const n = ++pedido.current;
    const t = setTimeout(() => {
      setCargando(true);
      apiFetch<ResultadoAudiencia>("/api/sorteos/audiencias", { method: "POST", body: JSON.stringify(filtros) })
        .then((d) => { if (n === pedido.current) { setRes(d); setError(null); } })
        .catch((e) => { if (n === pedido.current) setError((e as Error).message); })
        .finally(() => { if (n === pedido.current) setCargando(false); });
    }, 400);
    return () => clearTimeout(t);
  }, [filtros, conAntes, anteriores.length, elegidos.length]);

  const alternar = <T,>(lista: T[], v: T) => (lista.includes(v) ? lista.filter((x) => x !== v) : [...lista, v]);

  const porOrigen = useMemo(() => {
    const m = new Map<string, number>();
    for (const f of res?.filas ?? []) for (const o of (f.origen ?? "").split(" · ").filter(Boolean)) m.set(o, (m.get(o) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [res]);

  async function bajarExcel() {
    if (!filtros) return;
    setBajando(true);
    try { await descargarArchivoPost("/api/sorteos/audiencias/excel", filtros, "audiencia.xlsx"); }
    catch (e) { setError((e as Error).message); }
    finally { setBajando(false); }
  }

  return (
    <div className="space-y-5 pb-10">
      <EncabezadoPagina titulo="Audiencias" subtitulo="Armá listas de personas según lo que hicieron, para una campaña o para bajarlas en Excel." volver={{ href: "/sorteos/panel", label: "Sorteos" }} />

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="space-y-4">
          <Paso n={1} titulo="¿A quiénes?" ayuda="Podés elegir varios: la lista suma a todos, sin repetir personas.">
            <div className="grid gap-2 sm:grid-cols-2">
              {TIPOS.map((t) => {
                const activo = tipos.includes(t.id);
                return (
                  <button key={t.id} type="button" aria-pressed={activo} onClick={() => setTipos((l) => alternar(l, t.id))}
                    className={`flex items-center gap-3 rounded-2xl border p-3 text-left transition-all ${activo ? "border-[var(--brand)] bg-[var(--brand-50,#eef7f7)] ring-2 ring-[var(--brand)]/15" : "border-slate-200 bg-white hover:border-slate-300"}`}>
                    <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${t.tono}`}>{t.icono}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold text-slate-900">{t.titulo}</span>
                      <span className="block text-xs text-slate-500">{t.texto}</span>
                    </span>
                    <span className={`h-5 w-5 shrink-0 rounded-full border-2 ${activo ? "border-[var(--brand)] bg-[var(--brand)] shadow-[inset_0_0_0_3px_white]" : "border-slate-300"}`} aria-hidden />
                  </button>
                );
              })}
            </div>
          </Paso>

          <Paso n={2} titulo="¿Cuándo?" ayuda={conAntes && tipos.length === 1 ? "“Compraron en otro sorteo” mira los sorteos completos: el período no aplica." : "Hora de Paraguay."}>
            <div className="flex flex-wrap gap-2">
              {PERIODOS.map(([v, l]) => <Chip key={v} activo={periodo === v} onClick={() => setPeriodo(v)}>{v === "personalizado" ? <CalendarRange className="h-4 w-4" /> : null}{l}</Chip>)}
            </div>
            {periodo === "personalizado" ? (
              <div className="mt-3 grid max-w-md grid-cols-2 gap-2">
                <label className="text-xs text-slate-500">Desde<input type="date" className={`${INPUT} mt-1`} value={desde} onChange={(e) => setDesde(e.target.value)} /></label>
                <label className="text-xs text-slate-500">Hasta<input type="date" className={`${INPUT} mt-1`} value={hasta} min={desde} onChange={(e) => setHasta(e.target.value)} /></label>
              </div>
            ) : null}
            {periodo !== "todo" ? (
              <div className="mt-3">
                <button type="button" className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--brand)]" onClick={() => setVerHoras((v) => !v)}>
                  <Clock className="h-4 w-4" /> {verHoras ? "Sin horario" : "Afinar el horario"}
                </button>
                {verHoras ? (
                  <div className="mt-2 grid max-w-md grid-cols-2 gap-2">
                    <label className="text-xs text-slate-500">Desde la hora (primer día)<input type="time" className={`${INPUT} mt-1`} value={horaDesde} onChange={(e) => setHoraDesde(e.target.value)} /></label>
                    <label className="text-xs text-slate-500">Hasta la hora (último día)<input type="time" className={`${INPUT} mt-1`} value={horaHasta} onChange={(e) => setHoraHasta(e.target.value)} /></label>
                  </div>
                ) : null}
              </div>
            ) : null}
          </Paso>

          <Paso n={3} titulo={conAntes ? "¿En qué sorteo todavía no compraron?" : "¿De qué sorteo?"} ayuda={conAntes ? undefined : "Sin elegir ninguno, cuentan todos los sorteos."}>
            <div className="flex flex-wrap gap-2">
              {sorteos.map((s) => <Chip key={s.id} activo={elegidos.includes(s.id)} onClick={() => { setElegidos((l) => alternar(l, s.id)); setAnteriores((l) => l.filter((x) => x !== s.id)); }}><Ticket className="h-4 w-4" />{s.nombre}</Chip>)}
              {!sorteos.length ? <p className="text-sm text-slate-400">Todavía no hay sorteos.</p> : null}
            </div>
            {conAntes ? (
              <div className="mt-4 rounded-2xl bg-indigo-50/60 p-3">
                <p className="mb-2 text-sm font-semibold text-indigo-900">¿En qué sorteos ya compraron?</p>
                <div className="flex flex-wrap gap-2">
                  {sorteos.filter((s) => !elegidos.includes(s.id)).map((s) => <Chip key={s.id} activo={anteriores.includes(s.id)} onClick={() => setAnteriores((l) => alternar(l, s.id))}><History className="h-4 w-4" />{s.nombre}</Chip>)}
                </div>
              </div>
            ) : null}
          </Paso>

          <section className="rounded-3xl border border-slate-200 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
            <button type="button" className="flex w-full items-center justify-between gap-2 p-4 text-left sm:px-5" onClick={() => setMasFiltros((v) => !v)} aria-expanded={masFiltros}>
              <span className="text-[15px] font-semibold text-slate-900">Más filtros</span>
              <span className="flex items-center gap-2 text-xs text-slate-500">
                {[bmin || bmax ? "boletas" : null, excluir.trim() ? "excluidos" : null, agregar.trim() ? "agregados" : null].filter(Boolean).join(" · ")}
                <ChevronDown className={`h-4 w-4 transition-transform ${masFiltros ? "rotate-180" : ""}`} />
              </span>
            </button>
            {masFiltros ? (
              <div className="grid gap-4 border-t border-slate-100 p-4 sm:grid-cols-2 sm:px-5">
                <div className={conBoletas ? "" : "opacity-50"}>
                  <p className="mb-1 text-sm font-medium text-slate-800">Cantidad de boletas compradas</p>
                  <div className="grid grid-cols-2 gap-2">
                    <input className={INPUT} inputMode="numeric" placeholder="Mínimo" disabled={!conBoletas} value={bmin} onChange={(e) => setBmin(e.target.value.replace(/\D/g, ""))} aria-label="Mínimo de boletas" />
                    <input className={INPUT} inputMode="numeric" placeholder="Máximo" disabled={!conBoletas} value={bmax} onChange={(e) => setBmax(e.target.value.replace(/\D/g, ""))} aria-label="Máximo de boletas" />
                  </div>
                  <p className="mt-1 text-xs text-slate-500">{conBoletas ? "Suma de todas sus compras." : "Solo para los tipos de compras."}</p>
                </div>
                <div />
                <label className="text-sm font-medium text-slate-800">No incluir estos teléfonos
                  <textarea className={`${INPUT} mt-1 min-h-24 font-mono text-xs`} value={excluir} onChange={(e) => setExcluir(e.target.value)} placeholder={"0981 123 456\n0982 654 321"} />
                  <span className="text-xs font-normal text-slate-500">{num(telefonosDeTexto(excluir).length)} números</span>
                </label>
                <label className="text-sm font-medium text-slate-800">Sumar estos teléfonos
                  <textarea className={`${INPUT} mt-1 min-h-24 font-mono text-xs`} value={agregar} onChange={(e) => setAgregar(e.target.value)} placeholder="Uno por renglón o separados por coma" />
                  <span className="text-xs font-normal text-slate-500">{num(telefonosDeTexto(agregar).length)} números</span>
                </label>
              </div>
            ) : null}
          </section>
        </div>

        <aside className="xl:sticky xl:top-4 xl:self-start">
          <div className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-[0_8px_30px_rgba(15,23,42,0.06)]">
            <div className="bg-gradient-to-br from-[var(--brand)] to-[color-mix(in_srgb,var(--brand)_70%,black)] p-5 text-white">
              <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-white/80"><Users className="h-4 w-4" /> Tu audiencia</p>
              <p className="mt-1 flex items-baseline gap-2 text-4xl font-bold tabular-nums">
                {res ? num(res.total) : "—"}
                {cargando ? <Loader2 className="h-5 w-5 animate-spin text-white/80" /> : null}
              </p>
              <p className="text-sm text-white/80">{res ? (res.total === 1 ? "persona" : "personas") : conAntes && (!anteriores.length || !elegidos.length) ? "Elegí los sorteos de los dos lados" : !tipos.length ? "Elegí a quiénes" : "Calculando…"}</p>
              {porOrigen.length > 1 ? (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {porOrigen.map(([o, n]) => <span key={o} className="rounded-full bg-white/15 px-2.5 py-0.5 text-xs">{o} · {num(n)}</span>)}
                </div>
              ) : null}
            </div>

            <div className="grid grid-cols-2 gap-2 p-3">
              <button type="button" className={BOTON_PRIMARIO} disabled={!res?.total || !filtros} onClick={() => { sessionStorage.setItem(CLAVE_AUDIENCIA, JSON.stringify(filtros)); router.push("/sorteos/campanas/nueva"); }}>
                <Megaphone className="h-4 w-4" /> Mandar campaña
              </button>
              <button type="button" className={BOTON} disabled={!res?.total || bajando} onClick={bajarExcel}>
                {bajando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} Excel
              </button>
            </div>

            {error ? <p className="mx-3 mb-3 rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p> : null}

            {res?.filas.length ? (
              <ul className={`max-h-[55vh] divide-y divide-slate-100 overflow-y-auto border-t border-slate-100 transition-opacity ${cargando ? "opacity-60" : ""}`}>
                {res.filas.slice(0, 100).map((f) => (
                  <li key={f.telefono} className="flex items-center gap-3 px-4 py-2.5">
                    <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--brand-50,#eef7f7)] text-[11px] font-bold text-[var(--brand)]">{f.nombre ? iniciales(f.nombre) : <Phone className="h-3.5 w-3.5" />}</span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-slate-900">{f.nombre || telefonoLindo(f.telefono)}</p>
                      <p className="truncate text-xs text-slate-500">{f.nombre ? `${telefonoLindo(f.telefono)} · ` : ""}{f.detalle ?? f.origen}</p>
                    </div>
                  </li>
                ))}
                {res.total > 100 ? <li className="px-4 py-3 text-center text-xs text-slate-500">y {num(res.total - 100)} más en el Excel</li> : null}
              </ul>
            ) : res ? (
              <div className="flex flex-col items-center gap-2 border-t border-slate-100 p-8 text-center text-sm text-slate-500">
                <UserPlus className="h-6 w-6 text-slate-300" />
                Nadie cumple estos filtros. Probá con un período más largo u otro tipo.
              </div>
            ) : null}
          </div>
        </aside>
      </div>
    </div>
  );
}
