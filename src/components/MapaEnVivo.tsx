"use client";

/**
 * Mapa liviano estilo app de delivery, con mosaicos de OpenStreetMap y sin librerías: colores
 * apagados para que resalten los marcadores, encuadre automático y zoom (botones + / −, rueda del
 * mouse, pellizco en el celular) y arrastre para moverlo; "⤢" vuelve al encuadre de todo.
 *   · delivery: la moto (se desliza al cambiar de posición), con su etiqueta y color.
 *   · destino: la casa del cliente (pantalla de seguimiento), unida al delivery con una línea punteada.
 *   · parada: una entrega numerada de una hoja de ruta (color por estado); con `recorrido`, unidas en orden.
 *   · partida: el punto desde donde sale el delivery.
 */
import { useEffect, useRef, useState } from "react";

export type PuntoMapa = {
  lat: number; lng: number;
  tipo: "delivery" | "destino" | "parada" | "partida";
  etiqueta?: string;
  /** Número de la parada en la ruta. */
  numero?: number;
  /** Color del marcador (delivery o parada); si no, el color del mapa. */
  color?: string;
  /** Parada: pendiente | en_camino | entregado | no_entregado | mas_tarde. */
  estado?: string;
  /** Para agrupar el recorrido (paradas de la misma ruta). */
  grupo?: string;
  onClick?: () => void;
};

const TILE = 256;
const px = (lat: number, lng: number, z: number) => {
  const n = TILE * 2 ** z;
  const s = Math.sin((lat * Math.PI) / 180);
  return { x: ((lng + 180) / 360) * n, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n };
};
const COLOR_ESTADO: Record<string, string> = { entregado: "#059669", no_entregado: "#e11d48", en_camino: "#2563eb", mas_tarde: "#d97706" };

export function MapaEnVivo({ puntos, alto = 300, color = "#2563eb", recorrido = false }: {
  puntos: PuntoMapa[]; alto?: number; color?: string;
  /** Une las paradas de cada grupo en orden de número. */
  recorrido?: boolean;
}) {
  const caja = useRef<HTMLDivElement>(null);
  const [ancho, setAncho] = useState(360);
  // Lo que movió la persona: zoom extra sobre el encuadre y corrimiento en píxeles. null = encuadre automático.
  const [vista, setVista] = useState<{ dz: number; dx: number; dy: number } | null>(null);
  const arrastre = useRef<{ x: number; y: number; dx: number; dy: number } | null>(null);
  const dedos = useRef(new Map<number, { x: number; y: number }>());
  const pellizco = useRef<number | null>(null);

  useEffect(() => {
    const el = caja.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setAncho(Math.max(200, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Rueda del mouse: zoom (sin que la página haga scroll mientras el puntero está sobre el mapa).
  useEffect(() => {
    const el = caja.current;
    if (!el) return;
    const rueda = (e: WheelEvent) => {
      e.preventDefault();
      zoom(e.deltaY < 0 ? 1 : -1);
    };
    el.addEventListener("wheel", rueda, { passive: false });
    return () => el.removeEventListener("wheel", rueda);
  });

  if (!puntos.length) return null;

  // El zoom más cercano en el que entran todos los puntos con margen (arriba más, por las etiquetas).
  const mx = 56;
  const my = 70;
  let zFit = 16;
  if (puntos.length > 1) {
    for (zFit = 17; zFit > 9; zFit--) {
      const ps = puntos.map((p) => px(p.lat, p.lng, zFit));
      const w = Math.max(...ps.map((p) => p.x)) - Math.min(...ps.map((p) => p.x));
      const h = Math.max(...ps.map((p) => p.y)) - Math.min(...ps.map((p) => p.y));
      if (w <= ancho - mx * 2 && h <= alto - my * 2) break;
    }
  }
  const v = vista ?? { dz: 0, dx: 0, dy: 0 };
  const z = Math.min(19, Math.max(8, zFit + v.dz));
  const esc = 2 ** (z - zFit);
  const fit = puntos.map((p) => px(p.lat, p.lng, zFit));
  const cxFit = (Math.max(...fit.map((p) => p.x)) + Math.min(...fit.map((p) => p.x))) / 2;
  const cyFit = (Math.max(...fit.map((p) => p.y)) + Math.min(...fit.map((p) => p.y))) / 2 - 10;
  const cx = cxFit * esc - v.dx;
  const cy = cyFit * esc - v.dy;
  const x0 = cx - ancho / 2;
  const y0 = cy - alto / 2;
  const max = 2 ** z;
  const tiles: { x: number; y: number; key: string }[] = [];
  for (let tx = Math.floor(x0 / TILE); tx <= Math.floor((x0 + ancho) / TILE); tx++) {
    for (let ty = Math.floor(y0 / TILE); ty <= Math.floor((y0 + alto) / TILE); ty++) {
      if (ty < 0 || ty >= max) continue;
      tiles.push({ x: tx, y: ty, key: `${z}/${tx}/${ty}` });
    }
  }
  const ps = puntos.map((p) => ({ ...p, ...px(p.lat, p.lng, z) }));
  const deliverys = ps.filter((p) => p.tipo === "delivery");
  const casa = ps.find((p) => p.tipo === "destino");
  const paradas = ps.filter((p) => p.tipo === "parada");
  const partidas = ps.filter((p) => p.tipo === "partida");
  const grupos = recorrido
    ? [...new Set(paradas.map((p) => p.grupo ?? ""))].map((g) => paradas.filter((p) => (p.grupo ?? "") === g).sort((a, b) => (a.numero ?? 0) - (b.numero ?? 0)))
    : [];

  function zoom(paso: number) {
    setVista((a) => {
      const b = a ?? { dz: 0, dx: 0, dy: 0 };
      const dz = Math.min(19 - zFit, Math.max(8 - zFit, b.dz + paso));
      const f = 2 ** (dz - b.dz);
      return { dz, dx: b.dx * f, dy: b.dy * f };
    });
  }
  function abajo(e: React.PointerEvent) {
    if ((e.target as HTMLElement).closest("button,a")) return;
    dedos.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    if (dedos.current.size === 1) arrastre.current = { x: e.clientX, y: e.clientY, dx: v.dx, dy: v.dy };
    if (dedos.current.size === 2) {
      const [a, b] = [...dedos.current.values()];
      pellizco.current = Math.hypot(a.x - b.x, a.y - b.y);
      arrastre.current = null;
    }
  }
  function mover(e: React.PointerEvent) {
    if (!dedos.current.has(e.pointerId)) return;
    dedos.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (dedos.current.size === 2 && pellizco.current) {
      const [a, b] = [...dedos.current.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (d / pellizco.current > 1.35) { zoom(1); pellizco.current = d; }
      else if (pellizco.current / d > 1.35) { zoom(-1); pellizco.current = d; }
      return;
    }
    const r = arrastre.current;
    if (!r) return;
    setVista((a) => ({ dz: a?.dz ?? 0, dx: r.dx + (e.clientX - r.x), dy: r.dy + (e.clientY - r.y) }));
  }
  function arriba(e: React.PointerEvent) {
    dedos.current.delete(e.pointerId);
    if (dedos.current.size < 2) pellizco.current = null;
    if (!dedos.current.size) arrastre.current = null;
  }
  const BOTON = "flex h-9 w-9 items-center justify-center rounded-xl bg-white text-lg font-bold text-slate-700 shadow-md ring-1 ring-slate-200 active:bg-slate-100";

  return (
    <div ref={caja} className="relative w-full touch-none select-none overflow-hidden rounded-2xl bg-[#eef0f3] [cursor:grab] active:[cursor:grabbing]" style={{ height: alto }}
      onPointerDown={abajo} onPointerMove={mover} onPointerUp={arriba} onPointerCancel={arriba}>
      {/* Mapa apagado: menos ruido, resaltan los marcadores. */}
      <div className="absolute inset-0 [filter:saturate(0.25)_brightness(1.07)_contrast(0.92)]">
        {tiles.map((t) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={t.key} alt="" draggable={false} src={`https://tile.openstreetmap.org/${z}/${((t.x % max) + max) % max}/${t.y}.png`}
            className="pointer-events-none absolute select-none" style={{ left: t.x * TILE - x0, top: t.y * TILE - y0, width: TILE, height: TILE }} />
        ))}
      </div>
      <svg className="pointer-events-none absolute inset-0 h-full w-full">
        {deliverys.length === 1 && casa ? (
          <>
            <line x1={deliverys[0].x - x0} y1={deliverys[0].y - y0} x2={casa.x - x0} y2={casa.y - y0} stroke="white" strokeWidth={7} strokeLinecap="round" />
            <line x1={deliverys[0].x - x0} y1={deliverys[0].y - y0} x2={casa.x - x0} y2={casa.y - y0} stroke={deliverys[0].color ?? color} strokeWidth={4} strokeLinecap="round" strokeDasharray="1 9" />
          </>
        ) : null}
        {grupos.map((g, i) => g.length > 1 ? (
          <polyline key={i} points={g.map((p) => `${p.x - x0},${p.y - y0}`).join(" ")} fill="none" stroke={g[0].color ?? color} strokeOpacity={0.55} strokeWidth={3} strokeLinejoin="round" strokeDasharray="6 6" />
        ) : null)}
      </svg>
      {partidas.map((p, i) => (
        <div key={`pa${i}`} className="absolute" style={{ left: p.x - x0, top: p.y - y0 }}>
          <div className="absolute left-0 top-0 flex -translate-x-1/2 -translate-y-1/2 flex-col items-center">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl border-[3px] border-white bg-slate-700 text-base shadow-lg" title={p.etiqueta}>🏪</span>
          </div>
        </div>
      ))}
      {paradas.map((p, i) => {
        const c = COLOR_ESTADO[p.estado ?? ""] ?? p.color ?? "#0f172a";
        const hecha = p.estado === "entregado" || p.estado === "no_entregado";
        return (
          <div key={`pd${i}`} className="absolute" style={{ left: p.x - x0, top: p.y - y0 }}>
            <button type="button" onClick={p.onClick} title={p.etiqueta}
              className={`absolute left-0 top-0 flex h-7 min-w-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white px-1 text-xs font-extrabold text-white shadow-md ${hecha ? "opacity-60" : ""}`}
              style={{ backgroundColor: c }}>
              {p.estado === "entregado" ? "✓" : p.estado === "no_entregado" ? "✕" : p.numero ?? "•"}
            </button>
          </div>
        );
      })}
      {casa ? (
        <div className="absolute" style={{ left: casa.x - x0, top: casa.y - y0 }}>
          <div className="absolute bottom-0 left-0 flex -translate-x-1/2 flex-col items-center">
            {casa.etiqueta ? <span className="mb-1 whitespace-nowrap rounded-full bg-slate-900 px-2.5 py-1 text-[11px] font-bold text-white shadow-md">{casa.etiqueta}</span> : null}
            <span className="flex h-10 w-10 items-center justify-center rounded-full border-[3px] border-white bg-slate-900 text-lg shadow-lg">🏠</span>
            <span className="-mt-1 h-3 w-3 rotate-45 bg-slate-900 shadow" />
          </div>
        </div>
      ) : null}
      {deliverys.map((d, i) => (
        <div key={`d${i}`} className="absolute transition-all duration-[1500ms] ease-out" style={{ left: d.x - x0, top: d.y - y0 }}>
          <div className="absolute left-0 top-0 -translate-x-1/2 -translate-y-1/2">
            <span className="absolute inset-0 animate-ping rounded-full opacity-30" style={{ backgroundColor: d.color ?? color }} />
            <span className={`relative flex items-center justify-center rounded-full border-4 border-white shadow-xl ${deliverys.length > 1 ? "h-11 w-11 text-xl" : "h-14 w-14 text-2xl"}`} style={{ backgroundColor: d.color ?? color }}>🛵</span>
          </div>
          {d.etiqueta ? (
            <span className="absolute left-0 top-0 -translate-x-1/2 translate-y-7 whitespace-nowrap rounded-full bg-white px-2.5 py-1 text-[11px] font-bold text-slate-900 shadow-md">{d.etiqueta}</span>
          ) : null}
        </div>
      ))}
      {/* Zoom y recentrar. */}
      <div className="absolute right-2 top-2 flex flex-col gap-1.5">
        <button type="button" className={BOTON} onClick={() => zoom(1)} aria-label="Acercar">+</button>
        <button type="button" className={BOTON} onClick={() => zoom(-1)} aria-label="Alejar">−</button>
        {vista ? <button type="button" className={`${BOTON} text-base`} onClick={() => setVista(null)} aria-label="Ver todo" title="Ver todo">⤢</button> : null}
      </div>
      <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" className="absolute bottom-1.5 right-1.5 rounded bg-white/80 px-1.5 text-[10px] text-slate-500">© OpenStreetMap</a>
    </div>
  );
}

/** Distancia en km entre dos puntos (aprox., alcanza para una estimación). */
export function distanciaKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const r = Math.PI / 180;
  const x = (b.lng - a.lng) * r * Math.cos(((a.lat + b.lat) / 2) * r);
  const y = (b.lat - a.lat) * r;
  return Math.sqrt(x * x + y * y) * 6371;
}
