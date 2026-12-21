"use client";

/**
 * El seguimiento del pedido para el cliente (recetas 196–198), estilo app de delivery: estado
 * grande, barra de avance, el mapa con el delivery mientras está en camino (con distancia y
 * tiempo estimado), cuánto paga al recibir y un botón para escribirle a la tienda.
 * Se actualiza cada 10 s mientras está a la vista.
 */
import { useEffect, useState } from "react";
import { MessageCircle, Package, TriangleAlert } from "lucide-react";
import { MapaEnVivo, distanciaKm, type PuntoMapa } from "@/components/MapaEnVivo";
import type { SeguimientoPublico } from "@/lib/entregas/rutas";

const hora = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString("es-PY", { timeZone: "America/Asuncion", hour: "2-digit", minute: "2-digit", hour12: false }) : null);
const gs = (n: number) => `Gs ${Math.round(n).toLocaleString("es-PY")}`;
const haceMin = (iso: string) => {
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  return m < 1 ? "recién" : `hace ${m} min`;
};

export function Seguimiento({ token, inicial, color }: { token: string; inicial: SeguimientoPublico; color: string }) {
  const [s, setS] = useState(inicial);
  const terminado = s.estado === "entregado" || s.estado === "no_entregado";
  useEffect(() => {
    if (terminado) return;
    const id = setInterval(async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const r = await fetch(`/api/publico/seguimiento/${token}`, { cache: "no-store" });
        const j = (await r.json()) as { ok: boolean; data?: SeguimientoPublico };
        if (j.ok && j.data) setS(j.data);
      } catch {
        /* sin señal: se reintenta en el próximo ciclo */
      }
    }, 10_000);
    return () => clearInterval(id);
  }, [token, terminado]);

  const delivery = s.repartidor.split(" ")[0];
  const enCamino = s.estado === "en_camino";
  const llego = enCamino && !!s.llego_at;
  const km = enCamino && s.delivery && s.destino ? distanciaKm(s.delivery, { lat: s.destino[0], lng: s.destino[1] }) : null;
  // Estimación en moto: recorrido ~1,35 veces la línea recta, a ~22 km/h de promedio en ciudad.
  const minutos = km != null ? Math.max(2, Math.round(((km * 1.35) / 22) * 60)) : null;
  const puntos: PuntoMapa[] = [
    ...(enCamino && s.delivery ? [{ lat: s.delivery.lat, lng: s.delivery.lng, tipo: "delivery" as const, etiqueta: delivery }] : []),
    ...(enCamino && s.destino ? [{ lat: s.destino[0], lng: s.destino[1], tipo: "destino" as const, etiqueta: "Vos" }] : []),
  ];
  const paso = s.estado === "entregado" ? 3 : enCamino ? 2 : 1;
  const PASOS = ["Confirmado", "Preparando", "En camino", "Entregado"];

  const estado = llego
    ? { emoji: "📍", titulo: `${delivery} ya llegó`, sub: "Salí a recibir tu pedido 🙌" }
    : enCamino
      ? { emoji: "🛵", titulo: minutos != null ? `Llega en ~${minutos} min` : "Tu pedido va en camino", sub: km != null ? `${delivery} está a ${km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1).replace(".", ",")} km`}` : `Lo lleva ${delivery}` }
      : s.estado === "entregado"
        ? { emoji: "🎉", titulo: "¡Pedido entregado!", sub: `Lo recibiste a las ${hora(s.entregado_at)}. ¡Que lo disfrutes!` }
        : s.estado === "no_entregado"
          ? { emoji: "😕", titulo: "No pudimos entregarlo", sub: s.motivo ? `Motivo: ${s.motivo.toLowerCase()}` : "Escribinos y coordinamos otra entrega." }
          : { emoji: "📦", titulo: "Estamos preparando tu pedido", sub: "Te avisamos por WhatsApp cuando salga." };

  return (
    <div className="min-h-dvh bg-[#f4f5f7] pb-10" style={{ "--brand": color } as React.CSSProperties}>
      <header className="flex items-center justify-between px-4 pb-3 pt-4">
        <p className="flex items-center gap-2 text-sm font-extrabold tracking-tight text-slate-900">
          <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: color }} /> {s.tienda}
        </p>
        <span className="rounded-full bg-white px-3 py-1 text-xs font-semibold text-slate-600 shadow-sm ring-1 ring-slate-200">Pedido {s.etiqueta}</span>
      </header>

      <main className="mx-auto max-w-md space-y-3 px-3">
        {/* Estado + mapa */}
        <section className="overflow-hidden rounded-3xl bg-white shadow-sm ring-1 ring-slate-200/70">
          {puntos.length ? (
            <div className="p-2 pb-0">
              <MapaEnVivo puntos={puntos} color={color} alto={280} />
            </div>
          ) : null}
          <div className="flex items-start gap-3 p-5">
            {!puntos.length ? <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-slate-50 text-3xl">{estado.emoji}</span> : null}
            <div className="min-w-0">
              {s.cliente ? <p className="text-sm text-slate-500">Hola {s.cliente} 👋</p> : null}
              <h1 className="text-2xl font-extrabold leading-tight tracking-tight text-slate-900">{estado.titulo}</h1>
              <p className="mt-0.5 text-sm text-slate-600">{estado.sub}</p>
            </div>
          </div>
          {s.estado !== "no_entregado" ? (
            <div className="px-5 pb-5">
              <div className="grid grid-cols-4 gap-1.5">
                {PASOS.map((t, i) => (
                  <div key={t} className="h-1.5 overflow-hidden rounded-full bg-slate-100">
                    <div className={`h-full rounded-full ${i === paso && s.estado !== "entregado" ? "animate-pulse" : ""}`}
                      style={{ width: i <= paso ? "100%" : "0%", backgroundColor: s.estado === "entregado" ? "#10b981" : color }} />
                  </div>
                ))}
              </div>
              <div className="mt-1.5 grid grid-cols-4 gap-1.5 text-[11px]">
                {PASOS.map((t, i) => <span key={t} className={i <= paso ? "font-semibold text-slate-800" : "text-slate-400"}>{t}</span>)}
              </div>
            </div>
          ) : null}
        </section>

        {enCamino && s.delivery ? <p className="px-2 text-center text-[11px] text-slate-400">Ubicación de {delivery} {haceMin(s.delivery.at)} · tiempo aproximado</p> : null}
        {enCamino && !s.delivery ? <p className="px-2 text-center text-[11px] text-slate-400">El mapa aparece cuando {delivery} comparte su ubicación.</p> : null}

        {/* El delivery */}
        {enCamino || s.estado === "entregado" ? (
          <section className="flex items-center gap-3 rounded-3xl bg-white p-4 shadow-sm ring-1 ring-slate-200/70">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-2xl text-white" style={{ backgroundColor: color }}>🛵</span>
            <div className="min-w-0 flex-1">
              <p className="font-bold text-slate-900">{s.repartidor}</p>
              <p className="text-xs text-slate-500">Tu delivery{s.en_camino_at ? ` · salió ${hora(s.en_camino_at)}` : ""}</p>
            </div>
          </section>
        ) : null}

        {/* Qué paga al recibir */}
        {!terminado ? (
          <section className="rounded-3xl bg-white p-4 shadow-sm ring-1 ring-slate-200/70">
            {s.paga_al_recibir > 0 ? (
              <>
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Al recibir pagás</p>
                <p className="text-2xl font-extrabold tabular-nums text-slate-900">{gs(s.paga_al_recibir)}</p>
                <p className="text-xs text-slate-500">{s.envio?.monto && s.paga_al_recibir === s.envio.monto ? "Es el envío: tu pedido ya está pagado." : "Pedido + envío, en efectivo al delivery."}</p>
              </>
            ) : (
              <p className="text-sm font-semibold text-emerald-700">✅ Ya está todo pagado{s.envio?.gratis ? " y el envío es gratis" : ""}: no tenés que pagar nada al recibir.</p>
            )}
          </section>
        ) : null}

        {/* El pedido */}
        <section className="rounded-3xl bg-white p-4 shadow-sm ring-1 ring-slate-200/70">
          <p className="mb-2 flex items-center gap-2 text-sm font-bold text-slate-900"><Package className="h-4 w-4 text-slate-400" /> Tu pedido</p>
          <ul className="space-y-1 text-sm text-slate-700">
            {s.items.map((i, k) => (
              <li key={k} className="flex gap-2"><span className="min-w-6 rounded-md bg-slate-100 px-1.5 text-center text-xs font-bold leading-5 text-slate-700">{i.cantidad.toLocaleString("es-PY")}</span> {i.nombre}</li>
            ))}
          </ul>
          <p className="mt-3 flex justify-between border-t border-slate-100 pt-2 text-sm"><span className="text-slate-500">Total del pedido</span><b className="tabular-nums text-slate-900">{gs(s.total)}</b></p>
        </section>

        {s.estado === "no_entregado" ? (
          <p className="flex items-start gap-2 rounded-3xl bg-rose-50 p-4 text-sm text-rose-800"><TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" /> Escribinos por WhatsApp y coordinamos otra entrega.</p>
        ) : null}
        {s.whatsapp_tienda ? (
          <a href={`https://wa.me/${s.whatsapp_tienda}?text=${encodeURIComponent(`Hola! Consulta por mi pedido ${s.etiqueta}`)}`} target="_blank" rel="noreferrer"
            className="flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-[#25D366] text-sm font-bold text-white shadow-sm">
            <MessageCircle className="h-5 w-5" /> ¿Dudas? Escribinos
          </a>
        ) : null}
        {!terminado ? <p className="text-center text-[11px] text-slate-400">Esta página se actualiza sola.</p> : null}
      </main>
    </div>
  );
}
