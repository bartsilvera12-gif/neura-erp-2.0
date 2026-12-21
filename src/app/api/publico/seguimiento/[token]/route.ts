/**
 * API PÚBLICA (sin sesión) del seguimiento de un pedido (recetas 196/197): /seguimiento/<token>.
 *   GET → estado de la entrega y, mientras está en camino, la ubicación del delivery.
 */
import { NextResponse, type NextRequest } from "next/server";
import { permitirIp } from "../../mesas/limite";
import { TOKEN_ENTREGA_RE, seguimientoPorToken } from "@/lib/entregas/rutas";

export const dynamic = "force-dynamic";
const SIN_CACHE = { "Cache-Control": "no-store" };

export async function GET(req: NextRequest) {
  const segs = new URL(req.url).pathname.split("/").filter(Boolean);
  const token = segs[segs.indexOf("seguimiento") + 1] ?? "";
  if (!TOKEN_ENTREGA_RE.test(token)) return NextResponse.json({ ok: false, error: { message: "Pedido no encontrado" } }, { status: 404, headers: SIN_CACHE });
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  if (!permitirIp(`seguimiento:${ip}`, 120, 60_000)) return NextResponse.json({ ok: false, error: { message: "Demasiados pedidos" } }, { status: 429, headers: SIN_CACHE });
  const s = await seguimientoPorToken(token).catch(() => null);
  if (!s) return NextResponse.json({ ok: false, error: { message: "Pedido no encontrado" } }, { status: 404, headers: SIN_CACHE });
  return NextResponse.json({ ok: true, data: s }, { headers: SIN_CACHE });
}
