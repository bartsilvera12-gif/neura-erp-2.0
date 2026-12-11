/**
 * GET /api/sorteos/top?sorteo=&limite= → ranking de compradores por boletas confirmadas (receta 185).
 * Sin `sorteo`, de todos los sorteos.
 */
import { withTenant } from "@/lib/api/with-tenant";
import { ok } from "@/lib/api/responses";
import { falloSorteo, uuidValido } from "@/modules/sorteos/server";

export const dynamic = "force-dynamic";

export const GET = withTenant(async (ctx, req) => {
  const q = new URL(req.url).searchParams;
  const { data, error } = await ctx.db.rpc("sorteo_top_compradores", {
    p_sorteo: uuidValido(q.get("sorteo")) ? q.get("sorteo") : null,
    p_limite: Number(q.get("limite")) || 50,
  });
  if (error) return falloSorteo(error, "No se pudo leer el ranking");
  return ok(data);
}, { permiso: "sorteos_vender" });
