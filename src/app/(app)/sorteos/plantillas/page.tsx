"use client";

/**
 * /sorteos/plantillas — Plantillas de WhatsApp (receta 188): las aprobadas por Meta para mandar
 * campañas. Se traen de Meta/YCloud (Sincronizar) o se crean acá con vista previa en vivo; Meta
 * las revisa (minutos a horas) y recién aprobadas se pueden usar.
 */
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, Loader2, Plus, RefreshCw, Search, Send, Trash2, Upload } from "lucide-react";
import { apiFetch, apiForm } from "@/lib/api/client-fetch";
import { EncabezadoPagina } from "@/components/EncabezadoPagina";
import { Modal } from "@/components/Modal";
import { BOTON, BOTON_PRIMARIO, INPUT } from "@/modules/sorteos/ui";
import { VistaWhatsApp } from "@/modules/sorteos/VistaWhatsApp";
import {
  ESTADO_PLANTILLA, numerosVariables, problemaPlantilla, textoConVariables,
  type BotonPlantilla, type EncabezadoPlantilla, type NuevaPlantilla, type PlantillaFila,
} from "@/modules/sorteos/campanas";

type Canal = { id: string; nombre: string; proveedor: string; activo: boolean };
type Datos = { plantillas: PlantillaFila[]; canales: Canal[] };

const FILTROS: [string, string][] = [["todas", "Todas"], ["APPROVED", "Aprobadas"], ["PENDING", "En revisión"], ["REJECTED", "Rechazadas"]];

export default function PlantillasPage() {
  const [datos, setDatos] = useState<Datos | null>(null);
  const [filtro, setFiltro] = useState("todas");
  const [q, setQ] = useState("");
  const [sinc, setSinc] = useState(false);
  const [aviso, setAviso] = useState<{ tipo: "ok" | "error"; texto: string } | null>(null);
  const [nueva, setNueva] = useState(false);

  const cargar = () => apiFetch<Datos>("/api/sorteos/plantillas").then(setDatos).catch((e) => setAviso({ tipo: "error", texto: (e as Error).message }));
  useEffect(() => { void cargar(); }, []);

  async function sincronizar() {
    if (!datos?.canales.length) return;
    setSinc(true); setAviso(null);
    try {
      let total = 0;
      for (const c of datos.canales.filter((c) => c.proveedor !== "simulador")) {
        const r = await apiFetch<{ cantidad: number; plantillas: PlantillaFila[] }>("/api/sorteos/plantillas/sincronizar", { method: "POST", body: JSON.stringify({ canal_id: c.id }) });
        total += r.cantidad;
        setDatos((d) => (d ? { ...d, plantillas: r.plantillas } : d));
      }
      setAviso({ tipo: "ok", texto: `Listo: ${total} plantilla${total === 1 ? "" : "s"} al día con Meta.` });
    } catch (e) { setAviso({ tipo: "error", texto: (e as Error).message }); }
    finally { setSinc(false); }
  }

  const lista = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (datos?.plantillas ?? []).filter((p) => (filtro === "todas" || p.estado === filtro || (filtro === "PENDING" && p.estado === "IN_APPEAL"))
      && (!t || p.nombre.includes(t) || (p.cuerpo ?? "").toLowerCase().includes(t)));
  }, [datos, filtro, q]);
  const cuenta = (e: string) => (datos?.plantillas ?? []).filter((p) => e === "todas" || p.estado === e).length;
  const sinCanal = datos && !datos.canales.length;

  return (
    <div className="space-y-5 pb-10">
      <EncabezadoPagina titulo="Plantillas de WhatsApp" subtitulo="Los mensajes aprobados por Meta para mandar campañas." volver={{ href: "/sorteos/campanas", label: "Campañas" }}
        acciones={
          <div className="flex flex-wrap gap-2">
            <button type="button" className={BOTON} disabled={sinc || !datos?.canales.length} onClick={() => void sincronizar()}>
              {sinc ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} Sincronizar con Meta
            </button>
            <button type="button" className={BOTON_PRIMARIO} disabled={!datos?.canales.length} onClick={() => setNueva(true)}><Plus className="h-4 w-4" /> Nueva plantilla</button>
          </div>
        } />

      {sinCanal ? (
        <div className="flex items-start gap-3 rounded-3xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
          <div>
            <p className="font-semibold">Falta un canal de WhatsApp de la API oficial</p>
            <p className="mt-1">Las campañas se mandan con plantillas aprobadas por Meta, y eso necesita un canal de Meta o YCloud (por QR no se puede). Cargalo en <Link href="/conversaciones/canales" className="font-semibold underline">Omnicanal › Canales</Link> con el ID de la cuenta de WhatsApp Business.</p>
          </div>
        </div>
      ) : null}
      {aviso ? <p className={`rounded-2xl p-3 text-sm ${aviso.tipo === "ok" ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-700"}`}>{aviso.texto}</p> : null}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-2">
          {FILTROS.map(([v, l]) => (
            <button key={v} type="button" onClick={() => setFiltro(v)} aria-pressed={filtro === v}
              className={`inline-flex min-h-9 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium ring-1 ${filtro === v ? "bg-[var(--brand)] text-white ring-[var(--brand)]" : "bg-white text-slate-700 ring-slate-200"}`}>
              {l} <span className={`rounded-full px-1.5 text-xs ${filtro === v ? "bg-white/20" : "bg-slate-100"}`}>{cuenta(v)}</span>
            </button>
          ))}
        </div>
        <label className="relative sm:w-64">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input className={`${INPUT} pl-9`} placeholder="Buscar" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar plantilla" />
        </label>
      </div>

      {!datos ? (
        <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-slate-400" /></div>
      ) : lista.length ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {lista.map((p) => {
            const est = ESTADO_PLANTILLA[p.estado] ?? { label: p.estado, tono: "bg-slate-100 text-slate-700" };
            return (
              <article key={p.id} className="flex flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
                <VistaWhatsApp compacta cuerpo={p.cuerpo ?? ""} encabezado={p.encabezado} encabezadoTexto={p.encabezado_texto} pie={p.pie} botones={p.botones} />
                <div className="flex flex-1 flex-col gap-2 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <p className="min-w-0 break-all font-mono text-[13px] font-semibold text-slate-900">{p.nombre}</p>
                    <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ${est.tono}`}>{est.label}</span>
                  </div>
                  <p className="text-xs text-slate-500">
                    {p.categoria === "UTILITY" ? "Utilidad" : p.categoria === "MARKETING" ? "Marketing" : p.categoria ?? ""} · {p.idioma}
                    {p.variables ? ` · ${p.variables} variable${p.variables === 1 ? "" : "s"}` : ""}
                  </p>
                  {p.motivo ? <p className="rounded-xl bg-rose-50 p-2 text-xs text-rose-700">Motivo: {p.motivo}</p> : null}
                  {p.estado === "APPROVED" ? (
                    <Link href={`/sorteos/campanas/nueva?plantilla=${p.id}`} className={`${BOTON} mt-auto`}><Send className="h-4 w-4" /> Usar en una campaña</Link>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="flex flex-col items-center gap-3 rounded-3xl border border-dashed border-slate-300 bg-white p-10 text-center">
          <Send className="h-8 w-8 text-slate-300" />
          <p className="font-medium text-slate-700">{datos.plantillas.length ? "Ninguna plantilla con este filtro" : "Todavía no hay plantillas"}</p>
          <p className="max-w-md text-sm text-slate-500">Tocá <b>Sincronizar con Meta</b> para traer las que ya tenés, o creá una nueva: Meta la revisa y en general la aprueba en minutos.</p>
        </div>
      )}

      {nueva && datos ? <NuevaPlantillaModal canales={datos.canales} onClose={() => setNueva(false)} onCreada={(l) => { setDatos({ ...datos, plantillas: l }); setNueva(false); setAviso({ tipo: "ok", texto: "Plantilla enviada a Meta. Cuando la aprueben vas a poder usarla (tocá Sincronizar para ver si ya está)." }); }} /> : null}
    </div>
  );
}

const ENCABEZADOS: [EncabezadoPlantilla, string][] = [["ninguno", "Sin encabezado"], ["texto", "Texto"], ["imagen", "Foto"], ["video", "Video"], ["documento", "PDF"]];

function NuevaPlantillaModal({ canales, onClose, onCreada }: { canales: Canal[]; onClose: () => void; onCreada: (l: PlantillaFila[]) => void }) {
  const [f, setF] = useState<NuevaPlantilla>({
    canal_id: canales[0]?.id ?? "", nombre: "", idioma: "es", categoria: "MARKETING", encabezado: "ninguno", encabezado_texto: "",
    encabezado_path: null, cuerpo: "Hola {{1}} 👋\n\n", ejemplos: ["Ana"], pie: "", botones: [],
  });
  const [archivo, setArchivo] = useState<{ url: string | null; nombre: string } | null>(null);
  const [subiendo, setSubiendo] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof NuevaPlantilla>(k: K, v: NuevaPlantilla[K]) => setF((x) => ({ ...x, [k]: v }));
  const nums = numerosVariables(f.cuerpo);
  const problema = f.nombre ? problemaPlantilla(f) : null;

  function agregarVariable() {
    const n = (nums.at(-1) ?? 0) + 1;
    set("cuerpo", `${f.cuerpo}{{${n}}}`);
  }
  async function subir(file: File) {
    setSubiendo(true); setError(null);
    try {
      const fd = new FormData(); fd.append("file", file);
      const r = await apiForm<{ path: string; url: string | null }>("/api/sorteos/campanas/archivo", fd);
      set("encabezado_path", r.path); setArchivo({ url: r.url, nombre: file.name });
    } catch (e) { setError((e as Error).message); }
    finally { setSubiendo(false); }
  }
  async function guardar() {
    setBusy(true); setError(null);
    try { onCreada(await apiFetch<PlantillaFila[]>("/api/sorteos/plantillas", { method: "POST", body: JSON.stringify(f) })); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  const setBoton = (i: number, b: Partial<BotonPlantilla>) => set("botones", f.botones.map((x, j) => (j === i ? { ...x, ...b } : x)));

  return (
    <Modal titulo="Nueva plantilla" onClose={onClose} size="xl">
      <div className="grid gap-5 p-5 md:grid-cols-[minmax(0,1fr)_280px]">
        <div className="space-y-4">
          {canales.length > 1 ? (
            <label className="block text-sm font-medium text-slate-800">Canal
              <select className={`${INPUT} mt-1`} value={f.canal_id} onChange={(e) => set("canal_id", e.target.value)}>
                {canales.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
              </select>
            </label>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm font-medium text-slate-800">Nombre interno
              <input className={`${INPUT} mt-1 font-mono`} value={f.nombre} placeholder="promo_sorteo_navidad"
                onChange={(e) => set("nombre", e.target.value.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9_]+/g, "_"))} />
            </label>
            <div className="text-sm font-medium text-slate-800">Tipo
              <div className="mt-1 grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1">
                {(["MARKETING", "UTILITY"] as const).map((c) => (
                  <button key={c} type="button" onClick={() => set("categoria", c)} className={`rounded-lg py-1.5 text-sm ${f.categoria === c ? "bg-white font-semibold shadow-sm" : "text-slate-600"}`}>{c === "MARKETING" ? "Promoción" : "Aviso"}</button>
                ))}
              </div>
            </div>
          </div>

          <div>
            <p className="text-sm font-medium text-slate-800">Encabezado</p>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {ENCABEZADOS.map(([v, l]) => (
                <button key={v} type="button" onClick={() => { set("encabezado", v); if (!["imagen", "video", "documento"].includes(v)) { set("encabezado_path", null); setArchivo(null); } }}
                  className={`rounded-full px-3 py-1.5 text-sm ring-1 ${f.encabezado === v ? "bg-[var(--brand)] text-white ring-[var(--brand)]" : "bg-white text-slate-700 ring-slate-200"}`}>{l}</button>
              ))}
            </div>
            {f.encabezado === "texto" ? <input className={`${INPUT} mt-2`} maxLength={60} placeholder="¡Gran sorteo de Navidad!" value={f.encabezado_texto ?? ""} onChange={(e) => set("encabezado_texto", e.target.value)} /> : null}
            {["imagen", "video", "documento"].includes(f.encabezado) ? (
              <label className="mt-2 flex cursor-pointer items-center gap-3 rounded-2xl border border-dashed border-slate-300 p-3 text-sm text-slate-600 hover:border-[var(--brand)]">
                {subiendo ? <Loader2 className="h-5 w-5 animate-spin" /> : <Upload className="h-5 w-5" />}
                <span className="min-w-0 flex-1 truncate">{archivo ? archivo.nombre : "Subí un ejemplo (Meta lo usa para revisar; en cada campaña elegís el definitivo)"}</span>
                <input type="file" className="hidden" accept={f.encabezado === "imagen" ? "image/jpeg,image/png" : f.encabezado === "video" ? "video/mp4" : "application/pdf"} onChange={(e) => e.target.files?.[0] && void subir(e.target.files[0])} />
              </label>
            ) : null}
          </div>

          <div>
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium text-slate-800">Mensaje</p>
              <button type="button" className="text-sm font-medium text-[var(--brand)]" onClick={agregarVariable}>+ Variable</button>
            </div>
            <textarea className={`${INPUT} mt-1 min-h-36`} maxLength={1024} value={f.cuerpo} onChange={(e) => set("cuerpo", e.target.value)} />
            <p className="mt-1 text-xs text-slate-500">*negrita*, _cursiva_. Las variables ({"{{1}}"}, {"{{2}}"}…) se completan al mandar: nombre, boletas, etc. {f.cuerpo.length}/1024</p>
          </div>

          {nums.length ? (
            <div className="rounded-2xl bg-amber-50/70 p-3">
              <p className="mb-2 text-sm font-medium text-amber-900">Ejemplos para Meta</p>
              <div className="grid gap-2 sm:grid-cols-2">
                {nums.map((n, i) => (
                  <label key={n} className="flex items-center gap-2 text-sm">
                    <span className="font-mono text-xs text-amber-900">{`{{${n}}}`}</span>
                    <input className={INPUT} value={f.ejemplos[i] ?? ""} placeholder={i === 0 ? "Ana" : "ejemplo"}
                      onChange={(e) => { const ej = [...f.ejemplos]; ej[i] = e.target.value; set("ejemplos", ej); }} />
                  </label>
                ))}
              </div>
            </div>
          ) : null}

          <label className="block text-sm font-medium text-slate-800">Pie (opcional)
            <input className={`${INPUT} mt-1`} maxLength={60} placeholder="Respondé SALIR para no recibir más" value={f.pie ?? ""} onChange={(e) => set("pie", e.target.value)} />
          </label>

          <div>
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium text-slate-800">Botones (opcional)</p>
              <div className="flex gap-2 text-sm font-medium text-[var(--brand)]">
                <button type="button" disabled={f.botones.length >= 10} onClick={() => set("botones", [...f.botones, { tipo: "respuesta", texto: "" }])}>+ Respuesta</button>
                <button type="button" disabled={f.botones.length >= 10} onClick={() => set("botones", [...f.botones, { tipo: "enlace", texto: "", valor: "https://" }])}>+ Enlace</button>
              </div>
            </div>
            <div className="mt-2 space-y-2">
              {f.botones.map((b, i) => (
                <div key={i} className="flex gap-2">
                  <input className={INPUT} maxLength={25} placeholder={b.tipo === "respuesta" ? "Quiero mis boletas" : "Ver el sorteo"} value={b.texto} onChange={(e) => setBoton(i, { texto: e.target.value })} />
                  {b.tipo !== "respuesta" ? <input className={INPUT} placeholder="https://…" value={b.valor ?? ""} onChange={(e) => setBoton(i, { valor: e.target.value })} /> : null}
                  <button type="button" className="shrink-0 rounded-xl px-2 text-slate-400 hover:text-rose-600" aria-label="Quitar botón" onClick={() => set("botones", f.botones.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></button>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="md:sticky md:top-0 md:self-start">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">Así se va a ver</p>
          <VistaWhatsApp cuerpo={textoConVariables(f.cuerpo, f.ejemplos)} encabezado={f.encabezado} encabezadoTexto={f.encabezado_texto} encabezadoUrl={archivo?.url}
            pie={f.pie} botones={f.botones} />
        </div>
      </div>
      <div className="space-y-2 border-t border-slate-100 p-4">
        {error || problema ? <p className={`rounded-xl p-2.5 text-sm ${error ? "bg-rose-50 text-rose-700" : "bg-amber-50 text-amber-900"}`}>{error ?? problema}</p> : null}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" className={BOTON} onClick={onClose} disabled={busy}>Cancelar</button>
          <button type="button" className={BOTON_PRIMARIO} disabled={busy || subiendo || !f.nombre || !!problema} onClick={() => void guardar()}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Mandar a revisión de Meta
          </button>
        </div>
      </div>
    </Modal>
  );
}
