"use client";

/**
 * El seguimiento en vivo (recetas 196/197): pasos del pedido y, mientras está en camino, el mapa
 * con el delivery. Se actualiza cada 12 s mientras la página está a la vista.
 */
import { useEffect, useState } from "react";
import { Bike, Check, CheckCircle2, Clock, CreditCard, MapPin, Package, TriangleAlert } from "lucide-react";
import { MapaEnVivo, type PuntoMapa } from "@/components/MapaEnVivo";
import type { SeguimientoPublico } from "@/lib/entregas/rutas";

const hora = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("es-PY", { timeZone: "America/Asuncion", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }) : null;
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
    }, 12_000);
    return () => clearInterval(id);
  }, [token, terminado]);
  const estilo = { "--brand": color } as React.CSSProperties;
  const puntos: PuntoMapa[] = [
    ...(s.delivery ? [{ lat: s.delivery.lat, lng: s.delivery.lng, tipo: "delivery" as const }] : []),
    ...(s.destino && s.estado === "en_camino" ? [{ lat: s.destino[0], lng: s.destino[1], tipo: "destino" as const }] : []),
  ];

  const paso = s.estado === "entregado" ? 4 : s.estado === "en_camino" ? 3 : 2;
  const pasos = [
    { n: 1, titulo: "Pedido recibido", detalle: hora(s.pedido_at), icono: Package },
    { n: 2, titulo: s.pago_at ? "Pago confirmado · preparando" : "Preparando tu pedido", detalle: hora(s.pago_at), icono: CreditCard },
    { n: 3, titulo: "En camino", detalle: s.en_camino_at ? `${hora(s.en_camino_at)} · lo lleva ${s.repartidor}` : null, icono: Bike },
    { n: 4, titulo: "Entregado", detalle: hora(s.entregado_at), icono: CheckCircle2 },
  ];
  const quien = s.cliente ? `${s.cliente}, ` : "";
  const cabecera =
    s.estado === "entregado" ? { t: `${quien}${quien ? "tu" : "Tu"} pedido llegó 🎉`, c: "bg-emerald-600" }
    : s.estado === "en_camino" ? { t: `${quien}${s.repartidor.split(" ")[0]} va en camino con tu pedido 🛵`, c: "bg-blue-600" }
    : s.estado === "no_entregado" ? { t: `${quien}${quien ? "no" : "No"} pudimos entregar tu pedido`, c: "bg-rose-600" }
    : { t: `${quien}${quien ? "estamos" : "Estamos"} preparando tu pedido`, c: "bg-[var(--brand)]" };

  return (
    <div className="min-h-dvh bg-slate-50 pb-10" style={estilo}>
      <header className={`${cabecera.c} px-4 pb-8 pt-6 text-white`}>
        <div className="mx-auto max-w-xl">
          <p className="text-xs font-semibold uppercase tracking-wide opacity-80">{s.tienda} · Pedido {s.etiqueta}</p>
          <h1 className="mt-1 text-2xl font-bold">{cabecera.t}</h1>
          {s.estado === "en_camino" ? <p className="mt-1 text-sm opacity-90">Tené el celular a mano por si te llama.</p> : null}
        </div>
      </header>
      <main className="mx-auto -mt-4 max-w-xl space-y-3 px-4">
        {s.estado === "en_camino" && s.llego_at ? (
          <p className="flex items-center gap-2 rounded-2xl bg-emerald-600 p-4 text-sm font-bold text-white shadow-sm"><MapPin className="h-5 w-5 shrink-0" /> {s.repartidor.split(" ")[0]} ya llegó: salí a recibirlo 🙌</p>
        ) : null}
        {s.estado === "en_camino" ? (
          s.delivery ? (
            <section className="space-y-1.5 rounded-2xl border border-slate-200 bg-white p-2 shadow-sm">
              <MapaEnVivo puntos={puntos} />
              <p className="px-2 pb-1 text-xs text-slate-500">🛵 {s.repartidor.split(" ")[0]} · ubicación {haceMin(s.delivery.at)}{s.destino ? " · 🏠 tu ubicación" : ""}</p>
            </section>
          ) : (
            <p className="rounded-2xl border border-slate-200 bg-white p-3 text-xs text-slate-500 shadow-sm">El mapa aparece cuando el delivery comparte su ubicación.</p>
          )
        ) : null}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          {s.estado === "no_entregado" ? (
            <p className="flex items-start gap-2 text-sm text-rose-800">
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" /> El delivery no pudo entregarlo{s.motivo ? ` (${s.motivo.toLowerCase()})` : ""}. Escribinos por WhatsApp y coordinamos otra entrega.
            </p>
          ) : (
            <ol className="space-y-0">
              {pasos.map((x, i) => {
                const hecho = x.n < paso || (x.n === paso && s.estado === "entregado");
                const actual = x.n === paso && s.estado !== "entregado";
                const Icono = x.icono;
                return (
                  <li key={x.n} className="relative flex gap-3 pb-5 last:pb-0">
                    {i < pasos.length - 1 ? <span className={`absolute left-[17px] top-9 h-[calc(100%-2.25rem)] w-0.5 ${x.n < paso ? "bg-emerald-400" : "bg-slate-200"}`} /> : null}
                    <span className={`relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${hecho ? "bg-emerald-500 text-white" : actual ? "bg-blue-600 text-white ring-4 ring-blue-100" : "bg-slate-100 text-slate-400"}`}>
                      {hecho ? <Check className="h-5 w-5" /> : <Icono className="h-4 w-4" />}
                    </span>
                    <div className="min-w-0 pt-1.5">
                      <p className={`text-sm font-semibold ${hecho || actual ? "text-slate-900" : "text-slate-400"}`}>{x.titulo}</p>
                      {x.detalle && (hecho || actual) ? <p className="text-xs text-slate-500">{x.detalle}</p> : actual ? <p className="flex items-center gap-1 text-xs text-blue-700"><Clock className="h-3 w-3" /> Ahora</p> : null}
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </section>
        <section className="space-y-2 rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-700 shadow-sm">
          <p className="font-semibold text-slate-900">Tu pedido</p>
          <ul>{s.items.map((i, k) => <li key={k}><b className="tabular-nums">{i.cantidad.toLocaleString("es-PY")}</b> × {i.nombre}</li>)}</ul>
        </section>
        {!terminado ? <p className="text-center text-xs text-slate-400">Esta página se actualiza sola.</p> : null}
      </main>
    </div>
  );
}
