"use client";

/**
 * Mapa liviano con mosaicos de OpenStreetMap (sin librerías): encuadra los puntos que recibe y los
 * marca. Lo usa el seguimiento del pedido para mostrar al delivery y la casa del cliente.
 * Al cambiar los puntos, el encuadre se recalcula y los marcadores se mueven con transición.
 */
import { useEffect, useRef, useState } from "react";

export type PuntoMapa = { lat: number; lng: number; tipo: "delivery" | "destino" };

const TILE = 256;
const px = (lat: number, lng: number, z: number) => {
  const n = TILE * 2 ** z;
  const s = Math.sin((lat * Math.PI) / 180);
  return { x: ((lng + 180) / 360) * n, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n };
};

export function MapaEnVivo({ puntos, alto = 280 }: { puntos: PuntoMapa[]; alto?: number }) {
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

  // El zoom más cercano en el que entran todos los puntos (con margen); un solo punto: zoom 16.
  const margen = 56;
  let z = 16;
  if (puntos.length > 1) {
    for (z = 17; z > 10; z--) {
      const ps = puntos.map((p) => px(p.lat, p.lng, z));
      const w = Math.max(...ps.map((p) => p.x)) - Math.min(...ps.map((p) => p.x));
      const h = Math.max(...ps.map((p) => p.y)) - Math.min(...ps.map((p) => p.y));
      if (w <= ancho - margen * 2 && h <= alto - margen * 2) break;
    }
  }
  const ps = puntos.map((p) => ({ ...p, ...px(p.lat, p.lng, z) }));
  const cx = (Math.max(...ps.map((p) => p.x)) + Math.min(...ps.map((p) => p.x))) / 2;
  const cy = (Math.max(...ps.map((p) => p.y)) + Math.min(...ps.map((p) => p.y))) / 2;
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

  return (
    <div ref={caja} className="relative w-full overflow-hidden rounded-2xl bg-slate-100" style={{ height: alto }}>
      {tiles.map((t) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={t.key} alt="" draggable={false} src={`https://tile.openstreetmap.org/${z}/${((t.x % max) + max) % max}/${t.y}.png`}
          className="pointer-events-none absolute select-none" style={{ left: t.x * TILE - x0, top: t.y * TILE - y0, width: TILE, height: TILE }} />
      ))}
      {ps.map((p) => (
        <div key={p.tipo} className="absolute transition-all duration-1000 ease-out" style={{ left: p.x - x0, top: p.y - y0 }}>
          {p.tipo === "delivery" ? (
            <span className="relative -ml-5 -mt-5 flex h-10 w-10 items-center justify-center">
              <span className="absolute inset-0 animate-ping rounded-full bg-blue-500/30" />
              <span className="relative flex h-10 w-10 items-center justify-center rounded-full border-[3px] border-white bg-blue-600 text-lg shadow-lg">🛵</span>
            </span>
          ) : (
            <span className="-ml-4 -mt-9 flex h-9 w-8 items-start justify-center">
              <span className="flex h-8 w-8 items-center justify-center rounded-full rounded-br-none border-[3px] border-white bg-rose-600 text-sm shadow-lg [transform:rotate(45deg)]">
                <span className="[transform:rotate(-45deg)]">🏠</span>
              </span>
            </span>
          )}
        </div>
      ))}
      <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" className="absolute bottom-1 right-1 rounded bg-white/80 px-1.5 text-[10px] text-slate-600">© OpenStreetMap</a>
    </div>
  );
}
