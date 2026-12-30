/**
 * API PÚBLICA (sin sesión) de la página fija del delivery (receta 198): /delivery/<token>.
 *   GET  → sus rutas activas (y lo que terminó hoy). Las paradas se marcan con /api/publico/ruta/<token de la ruta>.
 *   POST { accion: "ubicacion", lat, lng, precision? } → su posición, para el mapa de los clientes.
 *   POST { accion: "retiro" | "devolucion" | "encomienda", cantidad, nota? } → anota lo que retiró del local, devolvió
 *        o llevó a la transportadora como encomienda (recetas 206 y 208).
 */
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { permitirIp } from "../../mesas/limite";
import { TOKEN_ENTREGA_RE, anotarRetiroDelivery, guardarUbicacionRepartidor, paginaRepartidor } from "@/lib/entregas/rutas";

export const dynamic = "force-dynamic";
const SIN_CACHE = { "Cache-Control": "no-store" };
const tokenDe = (url: string) => {
  const segs = new URL(url).pathname.split("/").filter(Boolean);
  const t = segs[segs.indexOf("repartidor") + 1] ?? "";
  return TOKEN_ENTREGA_RE.test(t) ? t : null;
};
const error = (message: string, status: number) => NextResponse.json({ ok: false, error: { message } }, { status, headers: SIN_CACHE });
const ip = (req: NextRequest) => req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";

export async function GET(req: NextRequest) {
  const token = tokenDe(req.url);
  if (!token) return error("Delivery no encontrado", 404);
  if (!permitirIp(`repartidor:${ip(req)}`, 120, 60_000)) return error("Demasiados pedidos, probá en un momento", 429);
  const p = await paginaRepartidor(token);
  if (!p) return error("Delivery no encontrado", 404);
  return NextResponse.json({ ok: true, data: p }, { headers: SIN_CACHE });
}

const cuerpo = z.discriminatedUnion("accion", [
  z.object({ accion: z.literal("ubicacion"), lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), precision: z.number().min(0).max(100_000).nullish() }),
  z.object({ accion: z.enum(["retiro", "devolucion", "encomienda"]), cantidad: z.number().int().min(1).max(1000), nota: z.string().max(300).nullish() }),
]);

export async function POST(req: NextRequest) {
  const token = tokenDe(req.url);
  if (!token) return error("Delivery no encontrado", 404);
  if (!permitirIp(`repartidor-ubic:${ip(req)}`, 60, 60_000)) return error("Demasiados pedidos, probá en un momento", 429);
  let body: unknown;
  try { body = await req.json(); } catch { return error("Pedido inválido", 400); }
  const p = cuerpo.safeParse(body);
  if (!p.success) return error("Datos inválidos", 422);
  const d = p.data;
  const fallo = d.accion === "ubicacion"
    ? await guardarUbicacionRepartidor(token, d.lat, d.lng, d.precision ?? null)
    : await anotarRetiroDelivery(token, d.accion, d.cantidad, d.nota ?? null);
  return fallo ? error(fallo, 409) : NextResponse.json({ ok: true }, { headers: SIN_CACHE });
}
