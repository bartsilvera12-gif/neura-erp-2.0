"use client";

/**
 * /caja/deliverys — Deliverys en vivo: para controlar el reparto desde la tienda.
 * Arriba el mapa con la posición de cada delivery (si comparte el GPS) y las entregas de sus rutas,
 * numeradas en orden y con color por estado; se puede hacer zoom y arrastrar. Al lado, cada ruta con
 * su avance, lo que lleva cobrado y por cobrar, y la lista de entregas con todo el detalle (cliente,
 * dirección, horarios de salida / llegada / entrega, cobro, comentarios y motivos). Se refresca sola.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { Bike, CheckCircle2, Clock, ExternalLink, MapPin, MessageCircle, Phone, RotateCw, TriangleAlert, XCircle } from "lucide-react";
import { apiFetch } from "@/lib/api/client-fetch";
import { useFuncion } from "@/lib/sesion/ContextoUsuario";
import { EncabezadoPagina } from "@/components/EncabezadoPagina";
import { MapaEnVivo, type PuntoMapa } from "@/components/MapaEnVivo";
import { BOTON } from "@/modules/rrhh/ui";

type Parada = {
  id: string; secuencia: number; estado: "asignado" | "en_camino" | "entregado" | "no_entregado"; motivo: string | null; llego_at: string | null;
  etiqueta: string; cliente: string; telefono: string | null; direccion: string | null; ubicacion: [number, number] | null; nota: string | null;
  items: { cantidad: number; nombre: string }[]; cobrar: number; envio?: { gratis: boolean; monto: number | null } | null; km: number | null; comentario: string | null;
  en_camino_at?: string | null; entregado_at?: string | null;
};
type Ruta = {
  ruta_id: string; numero: number; repartidor: string; telefono: string | null; estado: string; creado_at: string; creado_por: string | null;
  link: string; comentario: string | null;
  ubicacion: { lat: number; lng: number; at: string; precision: number | null } | null;
  partida: { nombre: string; ubicacion: [number, number] } | null;
  paradas: Parada[];
};

const COLORES = ["#2563eb", "#7c3aed", "#db2777", "#0891b2", "#ea580c", "#16a34a"];
const gs = (n: number) => `Gs ${Math.round(n).toLocaleString("es-PY")}`;
const hora = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleTimeString("es-PY", { timeZone: "America/Asuncion", hour: "2-digit", minute: "2-digit", hour12: false }) : null);
const hace = (iso: string) => {
  const min = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  return min < 1 ? "recién" : min < 60 ? `hace ${min} min` : `hace ${Math.round(min / 60)} h`;
};
const masTarde = (p: Parada) => p.estado === "asignado" && !!p.motivo?.startsWith("Más tarde");
const estadoParada = (p: Parada) => (masTarde(p) ? "mas_tarde" : p.estado === "asignado" ? "pendiente" : p.estado);
const ETIQUETA: Record<string, { texto: string; clase: string }> = {
  pendiente: { texto: "Pendiente", clase: "bg-slate-100 text-slate-600" },
  mas_tarde: { texto: "🕐 Más tarde", clase: "bg-amber-100 text-amber-800" },
  en_camino: { texto: "En camino", clase: "bg-blue-100 text-blue-700" },
  entregado: { texto: "Entregado", clase: "bg-emerald-100 text-emerald-700" },
  no_entregado: { texto: "No entregado", clase: "bg-rose-100 text-rose-700" },
};

export default function DeliverysEnVivoPage() {
  const activa = useFuncion("pedidos");
  const [rutas, setRutas] = useState<Ruta[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [elegida, setElegida] = useState<string | null>(null);
  const [abierta, setAbierta] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    try {
      setRutas((await apiFetch<{ rutas: Ruta[] }>("/api/pedidos-mostrador/whatsapp/deliverys")).rutas);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    if (!activa) return;
    void cargar();
    const id = setInterval(() => { if (document.visibilityState === "visible") void cargar(); }, 15_000);
    return () => clearInterval(id);
  }, [activa, cargar]);

  const enCurso = (rutas ?? []).filter((r) => r.estado === "activa");
  const visibles = (rutas ?? []).filter((r) => (elegida ? r.ruta_id === elegida : r.estado === "activa"));
  const colorDe = (id: string) => COLORES[Math.max(0, (rutas ?? []).findIndex((r) => r.ruta_id === id)) % COLORES.length];

  const puntos = useMemo<PuntoMapa[]>(() => visibles.flatMap((r) => {
    const c = colorDe(r.ruta_id);
    const ps: PuntoMapa[] = r.paradas.filter((p) => p.ubicacion).map((p) => ({
      lat: p.ubicacion![0], lng: p.ubicacion![1], tipo: "parada", numero: p.secuencia, estado: estadoParada(p), color: c, grupo: r.ruta_id,
      etiqueta: `${p.etiqueta} · ${p.cliente}`, onClick: () => { setAbierta(p.id); document.getElementById(`parada-${p.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" }); },
    }));
    if (r.partida) ps.push({ lat: r.partida.ubicacion[0], lng: r.partida.ubicacion[1], tipo: "partida", etiqueta: r.partida.nombre });
    if (r.ubicacion && r.estado === "activa") ps.push({ lat: r.ubicacion.lat, lng: r.ubicacion.lng, tipo: "delivery", color: c, etiqueta: `${r.repartidor.split(" ")[0]} · ${hace(r.ubicacion.at)}` });
    return ps;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [rutas, elegida]);

  return (
    <div className="space-y-4">
      <EncabezadoPagina
        kicker="Caja"
        titulo="Deliverys en vivo"
        subtitulo="Dónde está cada delivery y cómo va cada entrega. Se actualiza sola cada 15 segundos."
        volver={{ href: "/caja/pedidos-whatsapp", label: "Pedidos de WhatsApp" }}
        acciones={<button type="button" className={BOTON} onClick={() => void cargar()}><RotateCw className="h-4 w-4" /> Actualizar</button>}
      />
      {error ? <p className="flex items-center gap-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900"><TriangleAlert className="h-4 w-4" /> {error}</p> : null}
      {!rutas ? (
        <p className="py-10 text-center text-sm text-slate-500">Cargando…</p>
      ) : !rutas.length ? (
        <p className="rounded-2xl border border-dashed border-slate-200 p-10 text-center text-sm text-slate-500">Hoy no hay rutas. Armalas desde Pedidos de WhatsApp › Mandar a reparto.</p>
      ) : (
        <>
          {/* Qué rutas se ven en el mapa. */}
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setElegida(null)}
              className={`rounded-full px-3 py-1.5 text-sm font-semibold ring-1 ${!elegida ? "bg-slate-900 text-white ring-slate-900" : "bg-white text-slate-600 ring-slate-200"}`}>
              En curso ({enCurso.length})
            </button>
            {rutas.map((r) => (
              <button key={r.ruta_id} type="button" onClick={() => setElegida(r.ruta_id)}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-semibold ring-1 ${elegida === r.ruta_id ? "text-white" : "bg-white text-slate-700 ring-slate-200"}`}
                style={elegida === r.ruta_id ? { backgroundColor: colorDe(r.ruta_id), boxShadow: "none" } : undefined}>
                <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: colorDe(r.ruta_id) }} /> Ruta {r.numero} · {r.repartidor}
                {r.estado !== "activa" ? <span className="text-xs font-normal opacity-70">(terminada)</span> : null}
              </button>
            ))}
          </div>

          <div className="grid gap-4 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
            <div className="space-y-2 xl:sticky xl:top-4 xl:self-start">
              {puntos.length ? <MapaEnVivo puntos={puntos} alto={560} recorrido /> : <p className="rounded-2xl bg-slate-50 p-10 text-center text-sm text-slate-500">Las entregas de esta ruta no tienen ubicación en el mapa.</p>}
              <div className="flex flex-wrap gap-3 text-xs text-slate-500">
                {Object.entries(ETIQUETA).map(([k, v]) => <span key={k} className={`rounded-full px-2 py-0.5 font-semibold ${v.clase}`}>{v.texto}</span>)}
                <span>🛵 delivery (posición del GPS) · 🏪 punto de partida</span>
              </div>
            </div>

            <div className="space-y-4">
              {visibles.map((r) => <TarjetaRuta key={r.ruta_id} r={r} color={colorDe(r.ruta_id)} abierta={abierta} onAbrir={setAbierta} />)}
              {!visibles.length ? <p className="rounded-2xl bg-slate-50 p-6 text-center text-sm text-slate-500">No hay rutas en curso. Elegí una terminada arriba para verla.</p> : null}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function TarjetaRuta({ r, color, abierta, onAbrir }: { r: Ruta; color: string; abierta: string | null; onAbrir: (id: string | null) => void }) {
  const hechas = r.paradas.filter((p) => p.estado === "entregado").length;
  const fallidas = r.paradas.filter((p) => p.estado === "no_entregado").length;
  const pendientes = r.paradas.filter((p) => p.estado === "asignado" || p.estado === "en_camino");
  const cobrado = r.paradas.filter((p) => p.estado === "entregado").reduce((a, p) => a + p.cobrar, 0);
  const porCobrar = pendientes.reduce((a, p) => a + p.cobrar, 0);
  // De lo cobrado: el envío es del delivery; el resto (pedidos que pagan al recibir) se rinde a la tienda.
  const envios = r.paradas.filter((p) => p.estado === "entregado").reduce((a, p) => a + (p.envio && !p.envio.gratis ? p.envio.monto ?? 0 : 0), 0);
  const paraTienda = Math.max(0, cobrado - envios);
  const gpsViejo = !r.ubicacion || Date.now() - Date.parse(r.ubicacion.at) > 10 * 60_000;
  const tel = (r.telefono ?? "").replace(/\D/g, "");
  return (
    <article className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="space-y-3 p-4" style={{ borderTop: `4px solid ${color}` }}>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="flex items-center gap-2 truncate text-base font-bold text-slate-900"><Bike className="h-4 w-4" style={{ color }} /> Ruta {r.numero} · {r.repartidor}</p>
            <p className="text-xs text-slate-500">Armada {hora(r.creado_at)}{r.creado_por ? ` por ${r.creado_por}` : ""}{r.partida ? ` · sale de ${r.partida.nombre}` : ""}</p>
          </div>
          <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${r.estado !== "activa" ? "bg-emerald-50 text-emerald-700" : "bg-blue-50 text-blue-700"}`}>{r.estado !== "activa" ? "Terminada" : "En curso"}</span>
        </div>
        {r.estado === "activa" ? (
          <p className={`flex items-center gap-1.5 text-xs ${gpsViejo ? "text-amber-700" : "text-emerald-700"}`}>
            <MapPin className="h-3.5 w-3.5" />
            {r.ubicacion ? `GPS ${hace(r.ubicacion.at)}${gpsViejo ? " (no está compartiendo ahora)" : ""}` : "Todavía no compartió el GPS"}
          </p>
        ) : null}
        <div className="grid grid-cols-4 gap-2 text-center">
          <Dato n={`${hechas}/${r.paradas.length}`} t="entregadas" />
          <Dato n={String(pendientes.length)} t="pendientes" />
          <Dato n={gs(cobrado).replace("Gs ", "")} t="Gs cobrado" />
          <Dato n={gs(porCobrar).replace("Gs ", "")} t="Gs a cobrar" />
        </div>
        {cobrado ? <p className="text-xs text-slate-600">De lo cobrado: <b className="text-slate-900">{gs(paraTienda)}</b> es de la tienda (efectivo de pedidos, se rinde) y <b className="text-emerald-700">{gs(envios)}</b> son envíos del delivery.</p> : null}
        {fallidas ? <p className="text-xs font-semibold text-rose-700">{fallidas} no {fallidas === 1 ? "entregada" : "entregadas"}</p> : null}
        {r.comentario ? <p className="rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-700">💬 <b>Para el delivery:</b> {r.comentario}</p> : null}
        <div className="flex flex-wrap gap-2">
          <a className={`${BOTON} text-xs`} href={r.link} target="_blank" rel="noreferrer"><ExternalLink className="h-3.5 w-3.5" /> Ver su página</a>
          {tel ? <a className={`${BOTON} text-xs`} href={`tel:+${tel}`}><Phone className="h-3.5 w-3.5" /> Llamar</a> : null}
          {tel ? <a className={`${BOTON} text-xs`} href={`https://wa.me/${tel}`} target="_blank" rel="noreferrer"><MessageCircle className="h-3.5 w-3.5" /> WhatsApp</a> : null}
        </div>
      </div>
      <ol className="divide-y divide-slate-100 border-t border-slate-100">
        {r.paradas.map((p) => <FilaParada key={p.id} p={p} abierta={abierta === p.id} onAbrir={() => onAbrir(abierta === p.id ? null : p.id)} />)}
      </ol>
    </article>
  );
}

function FilaParada({ p, abierta, onAbrir }: { p: Parada; abierta: boolean; onAbrir: () => void }) {
  const e = ETIQUETA[estadoParada(p)];
  const tel = (p.telefono ?? "").replace(/\D/g, "");
  const tiempos = [
    p.en_camino_at ? `salió ${hora(p.en_camino_at)}` : null,
    p.llego_at ? `llegó ${hora(p.llego_at)}` : null,
    p.estado === "entregado" && p.entregado_at ? `entregó ${hora(p.entregado_at)}` : null,
  ].filter(Boolean).join(" · ");
  return (
    <li id={`parada-${p.id}`} className={abierta ? "bg-slate-50" : ""}>
      <button type="button" className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-slate-50" onClick={onAbrir}>
        <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${p.estado === "entregado" ? "bg-emerald-600 text-white" : p.estado === "no_entregado" ? "bg-rose-600 text-white" : "bg-slate-900 text-white"}`}>
          {p.estado === "entregado" ? <CheckCircle2 className="h-4 w-4" /> : p.estado === "no_entregado" ? <XCircle className="h-4 w-4" /> : p.secuencia}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-slate-900">{p.cliente} <span className="font-normal text-slate-400">· {p.etiqueta}</span></span>
          <span className="block truncate text-xs text-slate-500">{tiempos || p.direccion || "Sin dirección"}</span>
        </span>
        <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${e.clase}`}>{e.texto}</span>
      </button>
      {abierta ? (
        <div className="space-y-2 px-4 pb-3 pl-14 text-xs text-slate-600">
          {p.direccion ? <p className="flex items-start gap-1.5"><MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {p.direccion}{p.km != null ? ` · a ${p.km} km de la anterior` : ""}</p> : null}
          {tiempos ? <p className="flex items-center gap-1.5"><Clock className="h-3.5 w-3.5" /> {tiempos}</p> : null}
          <p>{p.items.map((i) => `${i.cantidad} × ${i.nombre.charAt(0)}${i.nombre.slice(1).toLowerCase()}`).join(", ")} · <b>{p.cobrar ? `cobrar ${gs(p.cobrar)}` : "nada que cobrar"}</b></p>
          {p.motivo ? <p className={masTarde(p) ? "text-amber-700" : "text-rose-700"}>{masTarde(p) ? "🕐 " : "Motivo: "}{p.motivo}</p> : null}
          {p.comentario ? <p className="text-[var(--brand)]">💬 {p.comentario}</p> : null}
          {p.nota ? <p className="rounded-lg bg-amber-50 px-2 py-1 text-amber-900">📝 {p.nota}</p> : null}
          {tel ? (
            <div className="flex gap-2 pt-1">
              <a className={`${BOTON} text-xs`} href={`tel:+${tel}`}><Phone className="h-3.5 w-3.5" /> Llamar al cliente</a>
              <a className={`${BOTON} text-xs`} href={`https://wa.me/${tel}`} target="_blank" rel="noreferrer"><MessageCircle className="h-3.5 w-3.5" /> WhatsApp</a>
            </div>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

function Dato({ n, t }: { n: string; t: string }) {
  return (
    <div className="rounded-xl bg-slate-50 px-1 py-2">
      <p className="truncate text-base font-extrabold tabular-nums text-slate-900">{n}</p>
      <p className="text-[10px] text-slate-500">{t}</p>
    </div>
  );
}
