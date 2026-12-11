"use client";

/** /sorteos/campanas/:id — una campaña en vivo (receta 188): embudo, avance, mensaje y personas. */
import { Suspense, useCallback, useEffect, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import {
  CheckCheck, CircleSlash, Clock, Loader2, MessageCircleReply, Pause, Play, Rocket, Search, Send, Trash2, Users, XCircle,
} from "lucide-react";
import { apiFetch } from "@/lib/api/client-fetch";
import { EncabezadoPagina } from "@/components/EncabezadoPagina";
import { BOTON, BOTON_PRIMARIO, INPUT, fechaHoraPY, telefonoLindo } from "@/modules/sorteos/ui";
import { VistaWhatsApp } from "@/modules/sorteos/VistaWhatsApp";
import { iniciales } from "@/modules/sorteos/Podio";
import { ESTADO_CAMPANA, textoConVariables, type CampanaFila, type PlantillaFila } from "@/modules/sorteos/campanas";
import { ProgresoCampana, SEGMENTOS, partes, pct } from "@/modules/sorteos/ProgresoCampana";

type Persona = { id: number; telefono: string; nombre: string | null; estado: string; error: string | null; enviado_at: string | null; respondio_at: string | null };
type Detalle = { campana: CampanaFila; plantilla: PlantillaFila | null; personas: Persona[] };

const num = (n: number) => n.toLocaleString("es-PY");
const ESTADO_PERSONA: Record<string, { label: string; tono: string }> = {
  pendiente: { label: "Por enviar", tono: "text-slate-500" }, enviando: { label: "Enviando", tono: "text-sky-600" },
  enviado: { label: "Enviado", tono: "text-sky-600" }, entregado: { label: "Entregado", tono: "text-sky-700" },
  leido: { label: "Leído", tono: "text-emerald-700" }, fallido: { label: "Falló", tono: "text-rose-600" }, cancelado: { label: "Cancelado", tono: "text-slate-400" },
};
const FILTROS: [string, string][] = [["", "Todos"], ["pendiente", "Por enviar"], ["enviado", "Enviados"], ["leido", "Leídos"], ["respondieron", "Respondieron"], ["fallido", "Fallidos"]];

function Campana() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const params = useSearchParams();
  const [d, setD] = useState<Detalle | null>(null);
  const [filtro, setFiltro] = useState("");
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(params.get("error"));
  const enviando = d?.campana.estado === "enviando";

  const cargar = useCallback(() => {
    const qs = new URLSearchParams({ ...(filtro ? { estado: filtro } : {}), ...(q.trim() ? { q: q.trim() } : {}) });
    return apiFetch<Detalle>(`/api/sorteos/campanas/${id}?${qs}`).then(setD).catch((e) => setError((e as Error).message));
  }, [id, filtro, q]);

  useEffect(() => {
    const t0 = setTimeout(() => void cargar(), q ? 300 : 0);
    const t = setInterval(() => void cargar(), enviando ? 3000 : 20000);
    return () => { clearTimeout(t0); clearInterval(t); };
  }, [cargar, enviando, q]);

  async function accion(a: "lanzar" | "pausar" | "reanudar" | "cancelar") {
    if (a === "cancelar" && !confirm("¿Cancelar la campaña? A los que faltan no se les va a mandar.")) return;
    setBusy(a); setError(null);
    try { await apiFetch(`/api/sorteos/campanas/${id}/accion`, { method: "POST", body: JSON.stringify({ accion: a }) }); await cargar(); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(null); }
  }
  async function borrar() {
    if (!confirm("¿Borrar la campaña y su historial?")) return;
    setBusy("borrar");
    try { await apiFetch(`/api/sorteos/campanas/${id}`, { method: "DELETE" }); router.push("/sorteos/campanas"); }
    catch (e) { setError((e as Error).message); setBusy(null); }
  }

  if (!d) return <div className="flex justify-center py-20">{error ? <p className="rounded-2xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p> : <Loader2 className="h-6 w-6 animate-spin text-slate-400" />}</div>;
  const c = d.campana;
  const k = c.conteos;
  const e = ESTADO_CAMPANA[c.estado];
  const minutos = enviando ? Math.max(1, Math.ceil(k.pendiente / Math.max(c.ritmo, 1) / 60)) : 0;
  const p = partes(k);
  const embudo = [
    { label: "Personas", valor: k.total, icono: <Users className="h-5 w-5" />, tono: "bg-slate-100 text-slate-700", de: null },
    { label: "Enviados", valor: k.enviado, icono: <Send className="h-5 w-5" />, tono: "bg-sky-100 text-sky-700", de: k.total },
    { label: "Leídos", valor: k.leido, icono: <CheckCheck className="h-5 w-5" />, tono: "bg-emerald-100 text-emerald-700", de: k.enviado },
    { label: "Respondieron", valor: k.respondieron, icono: <MessageCircleReply className="h-5 w-5" />, tono: "bg-violet-100 text-violet-700", de: k.enviado },
  ];

  return (
    <div className="space-y-5 pb-10">
      <EncabezadoPagina titulo={c.nombre} volver={{ href: "/sorteos/campanas", label: "Campañas" }}
        subtitulo={<span className="inline-flex flex-wrap items-center gap-2">
          <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${e.tono}`}>{enviando ? <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-500" /> : null}{e.label}</span>
          <span className="text-slate-500">{c.plantilla_nombre} · {c.iniciada_at ? `empezó ${fechaHoraPY(c.iniciada_at)}` : `creada ${fechaHoraPY(c.created_at)}`}</span>
        </span>}
        acciones={
          <div className="flex flex-wrap gap-2">
            {c.estado === "borrador" ? <button type="button" className={BOTON_PRIMARIO} disabled={!!busy} onClick={() => void accion("lanzar")}>{busy === "lanzar" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Rocket className="h-4 w-4" />} Enviar ahora</button> : null}
            {c.estado === "enviando" ? <button type="button" className={BOTON} disabled={!!busy} onClick={() => void accion("pausar")}><Pause className="h-4 w-4" /> Pausar</button> : null}
            {c.estado === "pausada" ? <button type="button" className={BOTON_PRIMARIO} disabled={!!busy} onClick={() => void accion("reanudar")}>{busy === "reanudar" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />} Seguir enviando</button> : null}
            {["borrador", "enviando", "pausada"].includes(c.estado) ? <button type="button" className={BOTON} disabled={!!busy} onClick={() => void accion("cancelar")}><CircleSlash className="h-4 w-4" /> Cancelar</button> : null}
            {["borrador", "terminada", "cancelada"].includes(c.estado) ? <button type="button" className={`${BOTON} text-rose-600`} disabled={!!busy} onClick={() => void borrar()}><Trash2 className="h-4 w-4" /> Borrar</button> : null}
          </div>
        } />

      {error ? <p className="rounded-2xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p> : null}
      {c.ultimo_error && c.estado === "pausada" ? (
        <p className="flex items-start gap-2 rounded-2xl bg-amber-50 p-3 text-sm text-amber-900"><XCircle className="mt-0.5 h-4 w-4 shrink-0" /> Se pausó sola: {c.ultimo_error}</p>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {embudo.map((x) => (
          <div key={x.label} className="rounded-3xl border border-slate-200 bg-white p-4">
            <div className="flex items-center justify-between">
              <span className={`flex h-10 w-10 items-center justify-center rounded-2xl ${x.tono}`}>{x.icono}</span>
              {x.de !== null ? <span className="text-sm font-semibold text-slate-500">{pct(x.valor, x.de)}%</span> : null}
            </div>
            <p className="mt-3 text-3xl font-bold tabular-nums text-slate-900">{num(x.valor)}</p>
            <p className="text-xs text-slate-500">{x.label}</p>
          </div>
        ))}
      </div>

      <section className="rounded-3xl border border-slate-200 bg-white p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[15px] font-semibold text-slate-900">Avance</h2>
          {enviando ? <span className="inline-flex items-center gap-1.5 text-sm text-sky-700"><Clock className="h-4 w-4" /> faltan ≈ {minutos} min</span> : null}
        </div>
        <ProgresoCampana conteos={k} alto="h-4" />
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1">
          {SEGMENTOS.map((s) => (
            <span key={s.clave} className="inline-flex items-center gap-1.5 text-xs text-slate-600"><span className={`h-2.5 w-2.5 rounded-full ${s.color}`} />{s.label} <b className="tabular-nums">{num(p[s.clave])}</b></span>
          ))}
        </div>
      </section>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white">
          <div className="flex flex-col gap-3 border-b border-slate-100 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap gap-1.5">
              {FILTROS.map(([v, l]) => (
                <button key={v} type="button" onClick={() => setFiltro(v)} aria-pressed={filtro === v}
                  className={`rounded-full px-3 py-1 text-sm ${filtro === v ? "bg-[var(--brand)] text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"}`}>{l}</button>
              ))}
            </div>
            <label className="relative sm:w-56">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input className={`${INPUT} pl-9`} placeholder="Nombre o teléfono" value={q} onChange={(ev) => setQ(ev.target.value)} aria-label="Buscar persona" />
            </label>
          </div>
          {d.personas.length ? (
            <ul className="max-h-[60vh] divide-y divide-slate-100 overflow-y-auto">
              {d.personas.map((x) => {
                const ep = ESTADO_PERSONA[x.estado] ?? { label: x.estado, tono: "text-slate-500" };
                return (
                  <li key={x.id} className="flex items-center gap-3 px-4 py-2.5">
                    <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--brand-50,#eef7f7)] text-[11px] font-bold text-[var(--brand)]">{x.nombre ? iniciales(x.nombre) : "#"}</span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-slate-900">{x.nombre || telefonoLindo(x.telefono)}</p>
                      <p className="truncate text-xs text-slate-500">{x.nombre ? telefonoLindo(x.telefono) : ""}{x.error ? ` · ${x.error}` : ""}</p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className={`text-xs font-semibold ${ep.tono}`}>{ep.label}</p>
                      {x.respondio_at ? <p className="text-[11px] font-medium text-violet-600">Respondió</p> : null}
                    </div>
                  </li>
                );
              })}
              {d.personas.length >= 300 ? <li className="px-4 py-3 text-center text-xs text-slate-500">Se muestran las primeras 300: buscá o filtrá para ver otras.</li> : null}
            </ul>
          ) : <p className="p-8 text-center text-sm text-slate-500">Nadie en este filtro.</p>}
        </section>

        <aside className="space-y-2 lg:sticky lg:top-4 lg:self-start">
          <p className="px-1 text-xs font-semibold uppercase tracking-wider text-slate-500">El mensaje</p>
          {d.plantilla ? (
            <div className="overflow-hidden rounded-3xl border border-slate-200">
              <VistaWhatsApp cuerpo={textoConVariables(d.plantilla.cuerpo ?? "", c.variables.map((v) => v.replace(/\{([^{}]+)\}/g, "‹$1›")))}
                encabezado={d.plantilla.encabezado} encabezadoTexto={d.plantilla.encabezado_texto} pie={d.plantilla.pie} botones={d.plantilla.botones} />
            </div>
          ) : <p className="rounded-3xl bg-slate-50 p-4 text-sm text-slate-500">La plantilla ya no existe.</p>}
        </aside>
      </div>
    </div>
  );
}

export default function CampanaPage() {
  return <Suspense fallback={<div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-slate-400" /></div>}><Campana /></Suspense>;
}
