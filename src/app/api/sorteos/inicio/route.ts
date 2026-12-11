/** GET /api/sorteos/inicio?sorteo= → todo lo del Inicio de un ERP de sorteos (receta 189). */
import { withTenant } from "@/lib/api/with-tenant";
import { ok } from "@/lib/api/responses";
import { falloSorteo, uuidValido } from "@/modules/sorteos/server";

export const dynamic = "force-dynamic";

export const GET = withTenant(async (ctx, req) => {
  const s = new URL(req.url).searchParams.get("sorteo");
  const { data, error } = await ctx.db.rpc("sorteo_inicio", { p_sorteo: uuidValido(s) ? s : null });
  if (error) return falloSorteo(error, "No se pudo cargar el inicio");
  return ok(data);
}, { permiso: "sorteos_vender" });
