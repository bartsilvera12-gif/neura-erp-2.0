"use client";

/**
 * Mapa liviano estilo app de delivery, con mosaicos de OpenStreetMap y sin librerías: colores
 * apagados para que resalten el delivery y la casa, una línea punteada entre los dos y el encuadre
 * automático. Al cambiar la posición, el delivery se desliza (transición).
 */
import { useEffect, useRef, useState } from "react";

export type PuntoMapa = { lat: number; lng: number; tipo: "delivery" | "destino"; etiqueta?: string };

const TILE = 256;
const px = (lat: number, lng: number, z: number) => {
  const n = TILE * 2 ** z;
  const s = Math.sin((lat * Math.PI) / 180);
  return { x: ((lng + 180) / 360) * n, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n };
};

export function MapaEnVivo({ puntos, alto = 300, color = "#2563eb" }: { puntos: PuntoMapa[]; alto?: number; color?: string }) {
  const caja = useRef<HTMLDivElement>(null);
  const [ancho, setAncho] = useState(360);
  useEffect(() => {
    const el = caja.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setAncho(Math.max(200, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  if (!puntos.length) return null;

  // El zoom más cercano en el que entran todos los puntos con margen (arriba más, por las etiquetas).
  const mx = 64;
  const my = 76;
  let z = 16;
  if (puntos.length > 1) {
    for (z = 17; z > 10; z--) {
      const ps = puntos.map((p) => px(p.lat, p.lng, z));
      const w = Math.max(...ps.map((p) => p.x)) - Math.min(...ps.map((p) => p.x));
      const h = Math.max(...ps.map((p) => p.y)) - Math.min(...ps.map((p) => p.y));
      if (w <= ancho - mx * 2 && h <= alto - my * 2) break;
    }
  }
  const ps = puntos.map((p) => ({ ...p, ...px(p.lat, p.lng, z) }));
  const cx = (Math.max(...ps.map((p) => p.x)) + Math.min(...ps.map((p) => p.x))) / 2;
  const cy = (Math.max(...ps.map((p) => p.y)) + Math.min(...ps.map((p) => p.y))) / 2 - 10;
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
  const del = ps.find((p) => p.tipo === "delivery");
  const casa = ps.find((p) => p.tipo === "destino");

  return (
    <div ref={caja} className="relative w-full overflow-hidden rounded-2xl bg-[#eef0f3]" style={{ height: alto }}>
      {/* Mapa apagado: menos ruido, resaltan los marcadores. */}
      <div className="absolute inset-0 [filter:saturate(0.25)_brightness(1.07)_contrast(0.92)]">
        {tiles.map((t) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={t.key} alt="" draggable={false} src={`https://tile.openstreetmap.org/${z}/${((t.x % max) + max) % max}/${t.y}.png`}
            className="pointer-events-none absolute select-none" style={{ left: t.x * TILE - x0, top: t.y * TILE - y0, width: TILE, height: TILE }} />
        ))}
      </div>
      {del && casa ? (
        <svg className="pointer-events-none absolute inset-0 h-full w-full">
          <line x1={del.x - x0} y1={del.y - y0} x2={casa.x - x0} y2={casa.y - y0} stroke="white" strokeWidth={7} strokeLinecap="round" />
          <line x1={del.x - x0} y1={del.y - y0} x2={casa.x - x0} y2={casa.y - y0} stroke={color} strokeWidth={4} strokeLinecap="round" strokeDasharray="1 9" />
        </svg>
      ) : null}
      {casa ? (
        <div className="absolute" style={{ left: casa.x - x0, top: casa.y - y0 }}>
          <div className="absolute bottom-0 left-0 flex -translate-x-1/2 flex-col items-center">
            {casa.etiqueta ? <span className="mb-1 whitespace-nowrap rounded-full bg-slate-900 px-2.5 py-1 text-[11px] font-bold text-white shadow-md">{casa.etiqueta}</span> : null}
            <span className="flex h-10 w-10 items-center justify-center rounded-full border-[3px] border-white bg-slate-900 text-lg shadow-lg">🏠</span>
            <span className="-mt-1 h-3 w-3 rotate-45 bg-slate-900 shadow" />
          </div>
        </div>
      ) : null}
      {del ? (
        <div className="absolute transition-all duration-[1500ms] ease-out" style={{ left: del.x - x0, top: del.y - y0 }}>
          <div className="absolute left-0 top-0 -translate-x-1/2 -translate-y-1/2">
            <span className="absolute inset-0 animate-ping rounded-full opacity-30" style={{ backgroundColor: color }} />
            <span className="relative flex h-14 w-14 items-center justify-center rounded-full border-4 border-white text-2xl shadow-xl" style={{ backgroundColor: color }}>🛵</span>
          </div>
          {del.etiqueta ? (
            <span className="absolute left-0 top-0 -translate-x-1/2 translate-y-8 whitespace-nowrap rounded-full bg-white px-2.5 py-1 text-[11px] font-bold text-slate-900 shadow-md">{del.etiqueta}</span>
          ) : null}
        </div>
      ) : null}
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
