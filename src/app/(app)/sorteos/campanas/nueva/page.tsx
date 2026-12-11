"use client";

/**
 * /sorteos/campanas/nueva — crear una campaña en tres pasos (receta 188):
 *   1. Mensaje: plantilla aprobada, variables (con datos de cada persona) y encabezado.
 *   2. Personas: una audiencia (como en Audiencias) o una lista importada de Excel.
 *   3. Revisar: nombre, ritmo, prueba a un número y enviar (o guardar en borrador).
 */
import { Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft, ArrowRight, BadgeCheck, Check, FileClock, FileSpreadsheet, History, Loader2, Megaphone, MessageCircle,
  MessageCircleOff, MessageCircleReply, Rocket, Save, Send, Ticket, Upload, Users, UserX,
} from "lucide-react";
import { apiFetch, apiForm } from "@/lib/api/client-fetch";
import { EncabezadoPagina } from "@/components/EncabezadoPagina";
import { BOTON, BOTON_PRIMARIO, INPUT, telefonoLindo } from "@/modules/sorteos/ui";
import type { SorteoFila } from "@/modules/sorteos/tipos";
import { VistaWhatsApp } from "@/modules/sorteos/VistaWhatsApp";
import { CAMPOS_PERSONA, completarTexto, normalizarClave, textoConVariables, type PlantillaFila } from "@/modules/sorteos/campanas";
import { CLAVE_AUDIENCIA, type FiltrosAudiencia, type Periodo, type ResultadoAudiencia, type TipoAudiencia } from "@/modules/sorteos/audiencias";

const num = (n: number) => n.toLocaleString("es-PY");

const TIPOS: { id: TipoAudiencia; titulo: string; icono: ReactNode }[] = [
  { id: "compraron", titulo: "Compraron", icono: <BadgeCheck className="h-4 w-4" /> },
  { id: "escribieron", titulo: "Escribieron", icono: <MessageCircle className="h-4 w-4" /> },
  { id: "no_compraron", titulo: "Escribieron y no compraron", icono: <MessageCircleOff className="h-4 w-4" /> },
  { id: "no_pagaron", titulo: "Reservaron y no pagaron", icono: <UserX className="h-4 w-4" /> },
  { id: "en_revision", titulo: "Comprobante por revisar", icono: <FileClock className="h-4 w-4" /> },
  { id: "anuncio", titulo: "Vinieron por anuncio", icono: <Megaphone className="h-4 w-4" /> },
];
const PERIODOS: [Periodo, string][] = [["hoy", "Hoy"], ["7", "7 días"], ["30", "30 días"], ["todo", "Todo"]];

type Importada = { telefono: string; nombre: string | null; datos: Record<string, string> };

function Chip({ activo, onClick, children }: { activo: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={activo}
      className={`inline-flex min-h-9 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium ring-1 transition-colors ${activo ? "bg-[var(--brand)] text-white ring-[var(--brand)]" : "bg-white text-slate-700 ring-slate-200 hover:ring-[var(--brand)]"}`}>
      {children}
    </button>
  );
}

function Pasos({ paso, onIr }: { paso: number; onIr: (n: number) => void }) {
  const nombres = ["Mensaje", "Personas", "Revisar y enviar"];
  return (
    <ol className="flex items-center gap-2 rounded-3xl border border-slate-200 bg-white p-2">
      {nombres.map((n, i) => {
        const hecho = i < paso;
        const actual = i === paso;
        return (
          <li key={n} className="flex flex-1 items-center gap-2">
            <button type="button" disabled={i > paso} onClick={() => onIr(i)}
              className={`flex w-full items-center gap-2 rounded-2xl px-3 py-2 text-left text-sm transition-colors ${actual ? "bg-[var(--brand-50,#eef7f7)] font-semibold text-slate-900" : hecho ? "text-slate-700 hover:bg-slate-50" : "text-slate-400"}`}>
              <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${actual || hecho ? "bg-[var(--brand)] text-white" : "bg-slate-100 text-slate-500"}`}>
                {hecho ? <Check className="h-4 w-4" /> : i + 1}
              </span>
              <span className="hidden sm:inline">{n}</span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

/** Lee un Excel o CSV: detecta la columna del teléfono y la del nombre; el resto queda para variables. */
async function leerPlanilla(file: File): Promise<{ filas: Importada[]; columnas: string[]; descartadas: number }> {
  const XLSX = await import("xlsx");
  const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
  const hoja = wb.Sheets[wb.SheetNames[0]];
  const crudas = XLSX.utils.sheet_to_json<Record<string, unknown>>(hoja, { defval: "", raw: false });
  if (!crudas.length) throw new Error("La planilla está vacía");
  const cols = Object.keys(crudas[0]);
  const digitos = (v: unknown) => String(v ?? "").replace(/\D/g, "").length;
  const colTel = cols.find((c) => /tel|cel|whats|phone|n[uú]mero|movil|m[oó]vil/i.test(c))
    ?? cols.map((c) => [c, crudas.slice(0, 50).filter((r) => digitos(r[c]) >= 8 && digitos(r[c]) <= 13).length] as const).sort((a, b) => b[1] - a[1]).find(([, n]) => n > 0)?.[0];
  if (!colTel) throw new Error("No encontré una columna con teléfonos (llamala “teléfono” o “celular”)");
  const colNombre = cols.find((c) => c !== colTel && /nombre|name|cliente|contacto/i.test(c)) ?? null;
  const otras = cols.filter((c) => c !== colTel && c !== colNombre);
  let descartadas = 0;
  const filas: Importada[] = [];
  for (const r of crudas) {
    const tel = String(r[colTel] ?? "").replace(/\D/g, "");
    if (tel.length < 6) { descartadas++; continue; }
    filas.push({
      telefono: tel, nombre: colNombre ? String(r[colNombre] ?? "").trim() || null : null,
      datos: Object.fromEntries(otras.map((c) => [normalizarClave(c), String(r[c] ?? "").trim()])),
    });
  }
  return { filas, columnas: otras.map(normalizarClave).filter(Boolean), descartadas };
}

function NuevaCampana() {
  const router = useRouter();
  const params = useSearchParams();
  const [paso, setPaso] = useState(0);
  const [plantillas, setPlantillas] = useState<PlantillaFila[] | null>(null);
  const [sorteos, setSorteos] = useState<SorteoFila[]>([]);
  const [plantillaId, setPlantillaId] = useState(params.get("plantilla") ?? "");
  const [variables, setVariables] = useState<string[]>([]);
  const [archivo, setArchivo] = useState<{ path: string; url: string | null; nombre: string } | null>(null);
  const [subiendo, setSubiendo] = useState(false);
  const [origen, setOrigen] = useState<"audiencia" | "excel">("audiencia");
  const [aud, setAud] = useState<FiltrosAudiencia>({
    tipos: ["compraron"], periodo: "30", sorteos: [], sorteos_anteriores: [], excluir: [], agregar: [], excluir_campana_horas: 24,
  });
  const [desdeAudiencias, setDesdeAudiencias] = useState(false);
  const [conteo, setConteo] = useState<ResultadoAudiencia | null>(null);
  const [contando, setContando] = useState(false);
  const [importada, setImportada] = useState<{ nombre: string; filas: Importada[]; columnas: string[]; descartadas: number } | null>(null);
  const [nombre, setNombre] = useState("");
  const [ritmo, setRitmo] = useState(20);
  const [prueba, setPrueba] = useState("");
  const [probando, setProbando] = useState(false);
  const [busy, setBusy] = useState(false);
  const [aviso, setAviso] = useState<{ tipo: "ok" | "error"; texto: string } | null>(null);
  const pedido = useRef(0);

  useEffect(() => {
    apiFetch<{ plantillas: PlantillaFila[] }>("/api/sorteos/plantillas").then((d) => setPlantillas(d.plantillas.filter((p) => p.estado === "APPROVED"))).catch(() => setPlantillas([]));
    apiFetch<SorteoFila[]>("/api/sorteos").then((l) => {
      setSorteos(l);
      const guardada = sessionStorage.getItem(CLAVE_AUDIENCIA);
      if (guardada) {
        sessionStorage.removeItem(CLAVE_AUDIENCIA);
        try { setAud({ ...(JSON.parse(guardada) as FiltrosAudiencia), excluir_campana_horas: 24 }); setDesdeAudiencias(true); return; } catch { /* sigue */ }
      }
      const activo = l.find((s) => s.estado === "activo");
      if (activo) setAud((a) => ({ ...a, sorteos: [activo.id] }));
    }).catch(() => {});
  }, []);

  const plantilla = plantillas?.find((p) => p.id === plantillaId) ?? null;
  useEffect(() => {
    if (!plantilla) return;
    setVariables((v) => Array.from({ length: plantilla.variables }, (_, i) => v[i] ?? (i === 0 ? "{primer_nombre}" : "")));
    if (!nombre) setNombre(`${plantilla.nombre.replace(/_/g, " ")} · ${new Date().toLocaleDateString("es-PY", { day: "2-digit", month: "2-digit" })}`);
  }, [plantilla]); // eslint-disable-line react-hooks/exhaustive-deps

  // Conteo en vivo de la audiencia.
  useEffect(() => {
    if (origen !== "audiencia" || !aud.tipos.length) { setConteo(null); return; }
    const n = ++pedido.current;
    const t = setTimeout(() => {
      setContando(true);
      apiFetch<ResultadoAudiencia>("/api/sorteos/audiencias", { method: "POST", body: JSON.stringify(aud) })
        .then((d) => n === pedido.current && setConteo(d)).catch(() => n === pedido.current && setConteo(null))
        .finally(() => n === pedido.current && setContando(false));
    }, 350);
    return () => clearTimeout(t);
  }, [aud, origen]);

  const conMedia = !!plantilla && ["imagen", "video", "documento"].includes(plantilla.encabezado);
  const total = origen === "audiencia" ? conteo?.total ?? 0 : importada?.filas.length ?? 0;
  const ejemplo = origen === "excel" && importada?.filas[0]
    ? importada.filas[0]
    : { telefono: conteo?.filas[0]?.telefono ?? "595981123456", nombre: conteo?.filas[0]?.nombre ?? "Ana Benítez", datos: { detalle: conteo?.filas[0]?.detalle ?? "3 bol. · Gs 30.000" } };
  const camposExtra = origen === "excel" ? importada?.columnas ?? [] : [];
  const listo1 = !!plantilla && variables.every((v) => v.trim()) && (!conMedia || !!archivo);
  const listo2 = total > 0;

  async function subir(file: File) {
    setSubiendo(true); setAviso(null);
    try {
      const fd = new FormData(); fd.append("file", file);
      const r = await apiForm<{ path: string; url: string | null }>("/api/sorteos/campanas/archivo", fd);
      setArchivo({ ...r, nombre: file.name });
    } catch (e) { setAviso({ tipo: "error", texto: (e as Error).message }); }
    finally { setSubiendo(false); }
  }
  async function importar(file: File) {
    setAviso(null);
    try { setImportada({ nombre: file.name, ...(await leerPlanilla(file)) }); }
    catch (e) { setAviso({ tipo: "error", texto: (e as Error).message || "No se pudo leer el archivo" }); }
  }

  const cuerpo = () => ({
    nombre, plantilla_id: plantillaId, variables, ritmo, encabezado_path: archivo?.path ?? null,
    audiencia: origen === "audiencia" ? aud : null,
    personas: origen === "excel" ? importada?.filas.slice(0, 15000) ?? [] : null,
  });

  async function crear(lanzar: boolean) {
    setBusy(true); setAviso(null);
    try {
      const { id } = await apiFetch<{ id: string }>("/api/sorteos/campanas", { method: "POST", body: JSON.stringify(cuerpo()) });
      if (lanzar) {
        try { await apiFetch(`/api/sorteos/campanas/${id}/accion`, { method: "POST", body: JSON.stringify({ accion: "lanzar" }) }); }
        catch (e) { router.push(`/sorteos/campanas/${id}?error=${encodeURIComponent((e as Error).message)}`); return; }
      }
      router.push(`/sorteos/campanas/${id}`);
    } catch (e) { setAviso({ tipo: "error", texto: (e as Error).message }); setBusy(false); }
  }

  async function mandarPrueba() {
    // La prueba necesita la campaña guardada: se crea en borrador y se queda ahí.
    setProbando(true); setAviso(null);
    try {
      const { id } = await apiFetch<{ id: string }>("/api/sorteos/campanas", { method: "POST", body: JSON.stringify(cuerpo()) });
      await apiFetch(`/api/sorteos/campanas/${id}/prueba`, { method: "POST", body: JSON.stringify({ telefono: prueba }) })
        .finally(() => apiFetch(`/api/sorteos/campanas/${id}`, { method: "DELETE" }).catch(() => {}));
      setAviso({ tipo: "ok", texto: `Listo: mandamos la prueba a ${telefonoLindo(prueba)}. Mirá cómo llegó.` });
    } catch (e) { setAviso({ tipo: "error", texto: (e as Error).message }); }
    finally { setProbando(false); }
  }

  const insertar = (i: number, campo: string) => setVariables((v) => v.map((x, j) => (j === i ? `${x}{${campo}}` : x)));
  const vistaCuerpo = plantilla ? textoConVariables(plantilla.cuerpo ?? "", variables.map((v) => completarTexto(v, ejemplo, "cliente"))) : "";

  return (
    <div className="space-y-5 pb-10">
      <EncabezadoPagina titulo="Nueva campaña" volver={{ href: "/sorteos/campanas", label: "Campañas" }} />
      <Pasos paso={paso} onIr={setPaso} />
      {aviso ? <p className={`rounded-2xl p-3 text-sm ${aviso.tipo === "ok" ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-700"}`}>{aviso.texto}</p> : null}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-4">
          {paso === 0 ? (
            <>
              <section className="rounded-3xl border border-slate-200 bg-white p-4 sm:p-5">
                <h2 className="mb-3 text-[15px] font-semibold text-slate-900">¿Qué mensaje mandás?</h2>
                {!plantillas ? <Loader2 className="h-5 w-5 animate-spin text-slate-400" /> : plantillas.length ? (
                  <div className="grid gap-2 sm:grid-cols-2">
                    {plantillas.map((p) => (
                      <button key={p.id} type="button" onClick={() => { setPlantillaId(p.id); setArchivo(null); }} aria-pressed={p.id === plantillaId}
                        className={`rounded-2xl border p-3 text-left transition-all ${p.id === plantillaId ? "border-[var(--brand)] ring-2 ring-[var(--brand)]/15" : "border-slate-200 hover:border-slate-300"}`}>
                        <p className="truncate font-mono text-[13px] font-semibold text-slate-900">{p.nombre}</p>
                        <p className="mt-1 line-clamp-2 text-xs text-slate-500">{p.cuerpo}</p>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-slate-500">No hay plantillas aprobadas todavía. <Link href="/sorteos/plantillas" className="font-semibold text-[var(--brand)]">Creá o sincronizá una</Link>.</p>
                )}
              </section>

              {plantilla && (plantilla.variables || conMedia) ? (
                <section className="space-y-4 rounded-3xl border border-slate-200 bg-white p-4 sm:p-5">
                  <h2 className="text-[15px] font-semibold text-slate-900">Completá el mensaje</h2>
                  {variables.map((v, i) => (
                    <div key={i}>
                      <label className="text-sm font-medium text-slate-800"><span className="mr-1 rounded bg-amber-100 px-1 font-mono text-xs text-amber-900">{`{{${i + 1}}}`}</span>
                        <input className={`${INPUT} mt-1`} value={v} onChange={(e) => setVariables((x) => x.map((y, j) => (j === i ? e.target.value : y)))} placeholder="Texto fijo o datos de la persona" />
                      </label>
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {[...CAMPOS_PERSONA.map((c) => c.clave), ...camposExtra].map((c) => (
                          <button key={c} type="button" onClick={() => insertar(i, c)} className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600 hover:bg-[var(--brand-50,#eef7f7)] hover:text-[var(--brand)]">+ {CAMPOS_PERSONA.find((x) => x.clave === c)?.label ?? c}</button>
                        ))}
                      </div>
                    </div>
                  ))}
                  {conMedia ? (
                    <label className="flex cursor-pointer items-center gap-3 rounded-2xl border border-dashed border-slate-300 p-4 text-sm text-slate-600 hover:border-[var(--brand)]">
                      {subiendo ? <Loader2 className="h-5 w-5 animate-spin" /> : <Upload className="h-5 w-5" />}
                      <span className="min-w-0 flex-1 truncate">{archivo ? archivo.nombre : `Subí ${plantilla.encabezado === "imagen" ? "la foto" : plantilla.encabezado === "video" ? "el video" : "el PDF"} del encabezado`}</span>
                      <input type="file" className="hidden" accept={plantilla.encabezado === "imagen" ? "image/jpeg,image/png" : plantilla.encabezado === "video" ? "video/mp4" : "application/pdf"} onChange={(e) => e.target.files?.[0] && void subir(e.target.files[0])} />
                    </label>
                  ) : null}
                </section>
              ) : null}
            </>
          ) : paso === 1 ? (
            <section className="space-y-4 rounded-3xl border border-slate-200 bg-white p-4 sm:p-5">
              <h2 className="text-[15px] font-semibold text-slate-900">¿A quiénes?</h2>
              <div className="grid grid-cols-2 gap-1 rounded-2xl bg-slate-100 p-1">
                {([["audiencia", "Una audiencia", <Users key="a" className="h-4 w-4" />], ["excel", "Importar Excel", <FileSpreadsheet key="e" className="h-4 w-4" />]] as const).map(([v, l, ic]) => (
                  <button key={v} type="button" onClick={() => setOrigen(v)} className={`flex items-center justify-center gap-2 rounded-xl py-2 text-sm ${origen === v ? "bg-white font-semibold shadow-sm" : "text-slate-600"}`}>{ic}{l}</button>
                ))}
              </div>
              {origen === "audiencia" ? (
                <div className="space-y-4">
                  {desdeAudiencias ? <p className="rounded-2xl bg-sky-50 p-3 text-sm text-sky-900">Usando la audiencia que armaste en Audiencias. Podés ajustarla acá.</p> : null}
                  <div className="flex flex-wrap gap-2">
                    {TIPOS.map((t) => <Chip key={t.id} activo={aud.tipos.includes(t.id)} onClick={() => setAud((a) => ({ ...a, tipos: a.tipos.includes(t.id) ? a.tipos.filter((x) => x !== t.id) : [...a.tipos, t.id] }))}>{t.icono}{t.titulo}</Chip>)}
                  </div>
                  <div>
                    <p className="mb-1.5 text-xs font-medium uppercase tracking-wider text-slate-500">Cuándo</p>
                    <div className="flex flex-wrap gap-2">
                      {PERIODOS.map(([v, l]) => <Chip key={v} activo={aud.periodo === v} onClick={() => setAud((a) => ({ ...a, periodo: v }))}>{l}</Chip>)}
                      {!PERIODOS.some(([v]) => v === aud.periodo) ? <Chip activo onClick={() => {}}>Personalizado</Chip> : null}
                    </div>
                  </div>
                  <div>
                    <p className="mb-1.5 text-xs font-medium uppercase tracking-wider text-slate-500">Sorteo</p>
                    <div className="flex flex-wrap gap-2">
                      {sorteos.map((s) => <Chip key={s.id} activo={aud.sorteos.includes(s.id)} onClick={() => setAud((a) => ({ ...a, sorteos: a.sorteos.includes(s.id) ? a.sorteos.filter((x) => x !== s.id) : [...a.sorteos, s.id] }))}><Ticket className="h-4 w-4" />{s.nombre}</Chip>)}
                    </div>
                    <p className="mt-1 text-xs text-slate-500">Sin elegir, cuentan todos. Para filtros más finos (compraron en otro sorteo, boletas, horario) armala en <Link href="/sorteos/audiencias" className="font-medium text-[var(--brand)]">Audiencias</Link>.</p>
                  </div>
                  <label className="flex items-center gap-3 rounded-2xl bg-slate-50 p-3 text-sm text-slate-700">
                    <input type="checkbox" className="h-4 w-4 accent-[var(--brand)]" checked={!!aud.excluir_campana_horas} onChange={(e) => setAud((a) => ({ ...a, excluir_campana_horas: e.target.checked ? 24 : null }))} />
                    <span className="flex-1">No mandarle a quien recibió otra campaña en las últimas</span>
                    <select className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-sm" disabled={!aud.excluir_campana_horas} value={aud.excluir_campana_horas ?? 24} onChange={(e) => setAud((a) => ({ ...a, excluir_campana_horas: Number(e.target.value) }))}>
                      {[12, 24, 48, 72, 168].map((h) => <option key={h} value={h}>{h === 168 ? "1 semana" : `${h} h`}</option>)}
                    </select>
                  </label>
                </div>
              ) : (
                <div className="space-y-3">
                  <label className="flex cursor-pointer flex-col items-center gap-2 rounded-3xl border-2 border-dashed border-slate-300 p-8 text-center text-sm text-slate-600 hover:border-[var(--brand)]">
                    <FileSpreadsheet className="h-8 w-8 text-emerald-600" />
                    <span className="font-medium text-slate-800">{importada ? importada.nombre : "Elegí un Excel o CSV"}</span>
                    <span className="text-xs text-slate-500">Una columna con el teléfono (y si querés, el nombre). Las demás columnas las podés usar en el mensaje. Hasta 15.000 filas.</span>
                    <input type="file" className="hidden" accept=".xlsx,.xls,.csv" onChange={(e) => e.target.files?.[0] && void importar(e.target.files[0])} />
                  </label>
                  {importada ? (
                    <p className="text-sm text-slate-600">{num(importada.filas.length)} teléfonos{importada.descartadas ? ` · ${num(importada.descartadas)} filas sin teléfono válido` : ""}{importada.filas.length > 15000 ? " · se usan las primeras 15.000" : ""}{importada.columnas.length ? ` · columnas para el mensaje: ${importada.columnas.join(", ")}` : ""}</p>
                  ) : null}
                </div>
              )}
            </section>
          ) : (
            <section className="space-y-4 rounded-3xl border border-slate-200 bg-white p-4 sm:p-5">
              <h2 className="text-[15px] font-semibold text-slate-900">Últimos detalles</h2>
              <label className="block text-sm font-medium text-slate-800">Nombre de la campaña
                <input className={`${INPUT} mt-1`} value={nombre} maxLength={120} onChange={(e) => setNombre(e.target.value)} />
              </label>
              <div>
                <p className="text-sm font-medium text-slate-800">Velocidad</p>
                <div className="mt-1 grid grid-cols-3 gap-1 rounded-2xl bg-slate-100 p-1">
                  {([[5, "Tranquila", "5 por segundo"], [20, "Normal", "20 por segundo"], [60, "Rápida", "60 por segundo"]] as const).map(([v, l, d]) => (
                    <button key={v} type="button" onClick={() => setRitmo(v)} className={`rounded-xl py-2 text-sm ${ritmo === v ? "bg-white font-semibold shadow-sm" : "text-slate-600"}`}>{l}<span className="block text-[11px] font-normal text-slate-500">{d}</span></button>
                  ))}
                </div>
                <p className="mt-1 text-xs text-slate-500">≈ {Math.max(1, Math.ceil(total / ritmo / 60))} min para {num(total)} personas.</p>
              </div>
              <div className="rounded-2xl bg-slate-50 p-3">
                <p className="text-sm font-medium text-slate-800">Probala antes en tu celular</p>
                <div className="mt-2 flex gap-2">
                  <input className={INPUT} inputMode="tel" placeholder="0981 123 456" value={prueba} onChange={(e) => setPrueba(e.target.value)} />
                  <button type="button" className={BOTON} disabled={probando || prueba.replace(/\D/g, "").length < 8} onClick={() => void mandarPrueba()}>
                    {probando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Probar
                  </button>
                </div>
              </div>
            </section>
          )}

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
            <button type="button" className={BOTON} onClick={() => (paso ? setPaso(paso - 1) : router.push("/sorteos/campanas"))}><ArrowLeft className="h-4 w-4" /> {paso ? "Atrás" : "Cancelar"}</button>
            {paso < 2 ? (
              <button type="button" className={BOTON_PRIMARIO} disabled={paso === 0 ? !listo1 : !listo2} onClick={() => setPaso(paso + 1)}>Siguiente <ArrowRight className="h-4 w-4" /></button>
            ) : (
              <div className="flex flex-col-reverse gap-2 sm:flex-row">
                <button type="button" className={BOTON} disabled={busy || nombre.trim().length < 2} onClick={() => void crear(false)}><Save className="h-4 w-4" /> Guardar borrador</button>
                <button type="button" className={BOTON_PRIMARIO} disabled={busy || nombre.trim().length < 2 || !listo1 || !listo2} onClick={() => void crear(true)}>
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Rocket className="h-4 w-4" />} Enviar a {num(total)} personas
                </button>
              </div>
            )}
          </div>
        </div>

        <aside className="space-y-3 lg:sticky lg:top-4 lg:self-start">
          <div className="overflow-hidden rounded-3xl border border-slate-200 bg-white">
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Vista previa</p>
              {ejemplo.nombre ? <p className="truncate text-xs text-slate-500">para {ejemplo.nombre}</p> : null}
            </div>
            {plantilla ? (
              <VistaWhatsApp cuerpo={vistaCuerpo} encabezado={plantilla.encabezado} encabezadoTexto={plantilla.encabezado_texto} encabezadoUrl={archivo?.url} pie={plantilla.pie} botones={plantilla.botones} />
            ) : <p className="p-6 text-center text-sm text-slate-400">Elegí una plantilla</p>}
          </div>
          <div className="flex items-center gap-3 rounded-3xl bg-gradient-to-br from-[var(--brand)] to-[color-mix(in_srgb,var(--brand)_70%,black)] p-4 text-white">
            <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-white/15">{origen === "excel" ? <FileSpreadsheet className="h-5 w-5" /> : aud.tipos.includes("respondieron") ? <MessageCircleReply className="h-5 w-5" /> : <Users className="h-5 w-5" />}</span>
            <div>
              <p className="flex items-center gap-2 text-2xl font-bold tabular-nums">{num(total)}{contando ? <Loader2 className="h-4 w-4 animate-spin text-white/80" /> : null}</p>
              <p className="text-xs text-white/80">personas van a recibirlo</p>
            </div>
          </div>
          {origen === "audiencia" && aud.tipos.includes("compraron_antes") ? <p className="flex items-center gap-2 px-1 text-xs text-slate-500"><History className="h-3.5 w-3.5" /> Incluye “compraron en otro sorteo”.</p> : null}
        </aside>
      </div>
    </div>
  );
}

export default function NuevaCampanaPage() {
  return <Suspense fallback={<div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-slate-400" /></div>}><NuevaCampana /></Suspense>;
}
