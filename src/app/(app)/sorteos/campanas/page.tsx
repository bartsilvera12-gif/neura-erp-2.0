"use client";

/** /sorteos/campanas — Campañas de WhatsApp (receta 188): lista con el avance de cada una, en vivo. */
import { useEffect, useState } from "react";
import Link from "next/link";
import { CheckCheck, FileText, Loader2, Megaphone, MessageCircleReply, Plus, Send, Users } from "lucide-react";
import { apiFetch } from "@/lib/api/client-fetch";
import { EncabezadoPagina } from "@/components/EncabezadoPagina";
import { BOTON, BOTON_PRIMARIO, fechaHoraPY } from "@/modules/sorteos/ui";
import { ESTADO_CAMPANA, type CampanaFila } from "@/modules/sorteos/campanas";
import { ProgresoCampana, pct } from "@/modules/sorteos/ProgresoCampana";

const num = (n: number) => n.toLocaleString("es-PY");

export default function CampanasPage() {
  const [lista, setLista] = useState<CampanaFila[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const enviando = !!lista?.some((c) => c.estado === "enviando");

  useEffect(() => {
    let vivo = true;
    const cargar = () => apiFetch<CampanaFila[]>("/api/sorteos/campanas").then((l) => vivo && setLista(l)).catch((e) => vivo && setError((e as Error).message));
    void cargar();
    const t = setInterval(cargar, enviando ? 4000 : 30000);
    return () => { vivo = false; clearInterval(t); };
  }, [enviando]);

  const tot = (lista ?? []).reduce((a, c) => ({ enviados: a.enviados + c.conteos.enviado, leidos: a.leidos + c.conteos.leido, resp: a.resp + c.conteos.respondieron }), { enviados: 0, leidos: 0, resp: 0 });

  return (
    <div className="space-y-5 pb-10">
      <EncabezadoPagina titulo="Campañas" subtitulo="Mensajes masivos por WhatsApp a tus audiencias, con plantillas aprobadas por Meta." volver={{ href: "/sorteos/panel", label: "Sorteos" }}
        acciones={
          <div className="flex flex-wrap gap-2">
            <Link href="/sorteos/audiencias" className={BOTON}><Users className="h-4 w-4" /> Audiencias</Link>
            <Link href="/sorteos/plantillas" className={BOTON}><FileText className="h-4 w-4" /> Plantillas</Link>
            <Link href="/sorteos/campanas/nueva" className={BOTON_PRIMARIO}><Plus className="h-4 w-4" /> Nueva campaña</Link>
          </div>
        } />

      {lista?.length ? (
        <div className="grid gap-3 sm:grid-cols-3">
          {[
            { icono: <Send className="h-5 w-5" />, label: "Mensajes enviados", valor: num(tot.enviados), tono: "bg-sky-100 text-sky-700" },
            { icono: <CheckCheck className="h-5 w-5" />, label: "Leídos", valor: `${pct(tot.leidos, tot.enviados)}%`, tono: "bg-emerald-100 text-emerald-700" },
            { icono: <MessageCircleReply className="h-5 w-5" />, label: "Respondieron", valor: num(tot.resp), tono: "bg-violet-100 text-violet-700" },
          ].map((k) => (
            <div key={k.label} className="flex items-center gap-3 rounded-3xl border border-slate-200 bg-white p-4">
              <span className={`flex h-11 w-11 items-center justify-center rounded-2xl ${k.tono}`}>{k.icono}</span>
              <div><p className="text-2xl font-bold tabular-nums text-slate-900">{k.valor}</p><p className="text-xs text-slate-500">{k.label}</p></div>
            </div>
          ))}
        </div>
      ) : null}

      {error ? <p className="rounded-2xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p> : null}

      {!lista ? (
        <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-slate-400" /></div>
      ) : lista.length ? (
        <div className="grid gap-3 lg:grid-cols-2">
          {lista.map((c) => {
            const e = ESTADO_CAMPANA[c.estado];
            const k = c.conteos;
            return (
              <Link key={c.id} href={`/sorteos/campanas/${c.id}`} className="group rounded-3xl border border-slate-200 bg-white p-4 transition-shadow hover:shadow-[0_8px_30px_rgba(15,23,42,0.08)] sm:p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-[15px] font-semibold text-slate-900 group-hover:text-[var(--brand)]">{c.nombre}</p>
                    <p className="truncate text-xs text-slate-500">{c.plantilla_nombre} · {fechaHoraPY(c.iniciada_at ?? c.created_at)}</p>
                  </div>
                  <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${e.tono}`}>
                    {c.estado === "enviando" ? <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-500" /> : null}{e.label}
                  </span>
                </div>
                <div className="mt-4"><ProgresoCampana conteos={k} /></div>
                <div className="mt-3 grid grid-cols-4 gap-2 text-center">
                  {[["Personas", num(k.total)], ["Enviados", num(k.enviado)], ["Leídos", `${pct(k.leido, k.enviado)}%`], ["Respondieron", num(k.respondieron)]].map(([l, v]) => (
                    <div key={l}><p className="text-base font-bold tabular-nums text-slate-900">{v}</p><p className="text-[11px] text-slate-500">{l}</p></div>
                  ))}
                </div>
                {c.ultimo_error && c.estado === "pausada" ? <p className="mt-3 truncate rounded-xl bg-amber-50 px-3 py-1.5 text-xs text-amber-900">{c.ultimo_error}</p> : null}
              </Link>
            );
          })}
        </div>
      ) : (
        <div className="relative overflow-hidden rounded-3xl border border-slate-200 bg-gradient-to-br from-white to-[var(--brand-50,#eef7f7)] p-8 text-center sm:p-12">
          <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-3xl bg-[var(--brand)] text-white shadow-lg"><Megaphone className="h-8 w-8" /></span>
          <h2 className="mt-4 text-xl font-bold text-slate-900">Tu primera campaña</h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-slate-600">Avisá del sorteo nuevo a quienes compraron antes, recordale el pago a quien reservó o mandá la promo a quien vino por un anuncio. En tres pasos.</p>
          <div className="mt-6 flex flex-wrap justify-center gap-2">
            <Link href="/sorteos/plantillas" className={BOTON}><FileText className="h-4 w-4" /> Ver plantillas</Link>
            <Link href="/sorteos/campanas/nueva" className={BOTON_PRIMARIO}><Plus className="h-4 w-4" /> Crear campaña</Link>
          </div>
        </div>
      )}
    </div>
  );
}
