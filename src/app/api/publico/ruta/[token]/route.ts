/**
 * API PÚBLICA (sin sesión) de la hoja de ruta del delivery (receta 196): /ruta/<token>.
 *   GET  → la ruta con sus paradas en orden.
 *   POST { parada, accion: "en_camino" | "llegue" | "entregado" | "no_entregado" | "mas_tarde", motivo? } → marca la parada
 *        ("mas_tarde": el cliente no puede ahora; sigue en la ruta, al final, y se le avisa)
 *        (En camino le manda al cliente el link de seguimiento por WhatsApp; Llegué, que salga a recibirlo).
 *   POST { accion: "ubicacion", lat, lng, precision? } → posición del celular del delivery (receta 197).
 * El token (48 hex) es la llave. Tope por IP en memoria.
 */
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { permitirIp } from "../../mesas/limite";
import { urlBase } from "@/lib/usuarios/cuentas";
import { TOKEN_ENTREGA_RE, gananciasRepartidor, guardarUbicacion, marcarParada, rutaPorToken } from "@/lib/entregas/rutas";

export const dynamic = "force-dynamic";
const SIN_CACHE = { "Cache-Control": "no-store" };
const tokenDe = (url: string) => {
  const segs = new URL(url).pathname.split("/").filter(Boolean);
  const t = segs[segs.indexOf("ruta") + 1] ?? "";
  return TOKEN_ENTREGA_RE.test(t) ? t : null;
};
const error = (message: string, status: number) => NextResponse.json({ ok: false, error: { message } }, { status, headers: SIN_CACHE });
const ip = (req: NextRequest) => req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";

export async function GET(req: NextRequest) {
  const token = tokenDe(req.url);
  if (!token) return error("Ruta no encontrada", 404);
  if (!permitirIp(`ruta:${ip(req)}`, 120, 60_000)) return error("Demasiados pedidos, probá en un momento", 429);
  const ruta = await rutaPorToken(token);
  if (!ruta) return error("Ruta no encontrada", 404);
  const { id: _id, empresa_id: _e, repartidor_id: repId, ...publica } = ruta;
  // Lo ganado por el delivery (hoy, semana, mes, total), también desde el link de una sola ruta.
  const ganancias = repId ? await gananciasRepartidor(repId).catch(() => undefined) : undefined;
  return NextResponse.json({ ok: true, data: { ...publica, ganancias } }, { headers: SIN_CACHE });
}

const marca = z.object({ parada: z.string().uuid(), motivo: z.string().trim().max(200).nullish() });
const cuerpo = z.discriminatedUnion("accion", [
  z.object({ accion: z.literal("ubicacion"), lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), precision: z.number().min(0).max(100_000).nullish() }),
  marca.extend({ accion: z.literal("en_camino") }),
  marca.extend({ accion: z.literal("llegue") }),
  marca.extend({ accion: z.literal("entregado") }),
  marca.extend({ accion: z.literal("no_entregado") }),
  marca.extend({ accion: z.literal("mas_tarde") }),
]);
type Cuerpo =
  | { accion: "ubicacion"; lat: number; lng: number; precision?: number | null }
  | { accion: "en_camino" | "llegue" | "entregado" | "no_entregado" | "mas_tarde"; parada: string; motivo?: string | null };

export async function POST(req: NextRequest) {
  const token = tokenDe(req.url);
  if (!token) return error("Ruta no encontrada", 404);
  if (!permitirIp(`ruta-marcar:${ip(req)}`, 60, 60_000)) return error("Demasiados pedidos, probá en un momento", 429);
  let body: unknown;
  try { body = await req.json(); } catch { return error("Pedido inválido", 400); }
  const p = cuerpo.safeParse(body);
  if (!p.success) return error(p.error.issues.map((i) => i.message).join("; "), 422);
  const d = p.data as Cuerpo;
  const fallo = d.accion === "ubicacion"
    ? await guardarUbicacion(token, d.lat, d.lng, d.precision ?? null)
    : await marcarParada(token, d.parada, d.accion, d.motivo ?? null, urlBase(req));
  if (fallo) return error(fallo, 409);
  return NextResponse.json({ ok: true }, { headers: SIN_CACHE });
}
