/**
 * Agencias de TSI (Transportadora San Ignacio) para recomendar a clientes fuera de la zona de delivery.
 * Datos de https://www.tsi.com.py/rutas-y-frecuencias (208 agencias y localidades, 22/12/2026), con la
 * ubicación de su mapa. Tipos: "agencia" (solo retiro), "ambos" (retiro y entrega en puerta) y
 * "puerta" (localidad sin agencia: TSI entrega en la puerta desde otra agencia, la que dice "d").
 * Para actualizar: volver a bajar la página y regenerar tsi.json.
 */
import datos from "./tsi.json";

type Agencia = { n: string; t: "agencia" | "ambos" | "puerta"; d: string; e: string; lv: string; s: string; w: string; p?: [number, number] };
const AGENCIAS = (datos as { agencias: Agencia[] }).agencias;

const norm = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();

function km(a: [number, number], b: [number, number]): number {
  const r = Math.PI / 180;
  const x = (b[1] - a[1]) * r * Math.cos(((a[0] + b[0]) / 2) * r);
  const y = (b[0] - a[0]) * r;
  return Math.sqrt(x * x + y * y) * 6371;
}

const mapa = (p?: [number, number]) => (p ? `https://www.google.com/maps/search/?api=1&query=${p[0]},${p[1]}` : null);
const ficha = (a: Agencia, desde?: [number, number]) => ({
  agencia: `TSI ${a.n}`,
  direccion: a.d,
  ...(desde && a.p ? { distancia_km: Math.round(km(desde, a.p) * 10) / 10 } : {}),
  horario: [a.lv && !/sin/i.test(a.lv) ? (/^(de\s)?\d/i.test(a.lv) ? `Lun a vie ${a.lv}` : a.lv) : "", a.s && !/sin/i.test(a.s) ? `Sáb ${a.s}` : ""].filter(Boolean).join(" · ") || null,
  entrega_en_puerta: a.t === "agencia" ? "no (solo retiro en agencia)" : a.e || null,
  whatsapp: a.w || null,
  mapa: mapa(a.p),
});

/**
 * Qué agencia le conviene: por la ubicación del cliente (las más cercanas) o por el nombre de su
 * ciudad. Si TSI entrega en la puerta en esa localidad, también lo dice.
 */
export function agenciasTSI(punto: [number, number] | null, ciudad: string | null) {
  const q = ciudad ? norm(ciudad) : "";
  const porNombre = q ? AGENCIAS.filter((a) => norm(a.n) === q || norm(a.n).startsWith(`${q} `) || q.startsWith(norm(a.n))) : [];
  const centro: [number, number] | null = punto ?? porNombre.find((a) => a.p)?.p ?? null;
  if (!centro && !porNombre.length) return { error: "TSI no tiene esa ciudad en su lista. Si no sabés dónde queda, pedile la ubicación 📍. Si queda donde TSI no llega (por ejemplo el Chaco: Loma Plata, Filadelfia, Neuland), decile que nuestro delivery es solo en Central y preguntale si tiene alguna transportadora que llegue a su ciudad, para mandárselo por esa. No lo pases a una persona por esto." };
  const fisicas = AGENCIAS.filter((a) => a.t !== "puerta" && a.p);
  const cercanas = centro ? [...fisicas].sort((a, b) => km(centro, a.p!) - km(centro, b.p!)).slice(0, 2) : porNombre.filter((a) => a.t !== "puerta").slice(0, 2);
  // Localidad con entrega en la puerta (la del nombre, o la más cercana si está a menos de 8 km).
  const puerta = porNombre.find((a) => a.t !== "agencia")
    ?? (centro ? AGENCIAS.filter((a) => a.t !== "agencia" && a.p && km(centro, a.p) < 8).sort((a, b) => km(centro, a.p!) - km(centro, b.p!))[0] : undefined);
  return {
    agencias_mas_cercanas: cercanas.map((a) => ficha(a, centro ?? undefined)),
    entrega_en_puerta: puerta ? { localidad: puerta.n, dias: puerta.e || null, nota: puerta.t === "puerta" ? `TSI la entrega desde: ${puerta.d}` : null } : null,
    como_usarlo: "Recomendale la agencia más cercana (nombre, dirección, horario y el link del mapa). Si hay entrega en la puerta en su localidad, ofrecé esa opción con sus días. El flete lo cobra TSI.",
  };
}
