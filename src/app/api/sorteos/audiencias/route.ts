/**
 * POST /api/sorteos/audiencias → { total, filas } de la audiencia (receta 187). Body: filtrosAudiencia.
 * Para la vista previa devuelve hasta 300 personas; el total es el de toda la lista.
 */
import { withTenant } from "@/lib/api/with-tenant";
import { ok } from "@/lib/api/responses";
import { filtrosAudiencia, parametrosAudiencia } from "@/modules/sorteos/audiencias";
import { falloSorteo } from "@/modules/sorteos/server";

export const dynamic = "force-dynamic";

export const POST = withTenant(async (ctx, _req, body) => {
  const { data, error } = await ctx.db.rpc("sorteo_audiencia", { p: parametrosAudiencia(body, 300) });
  if (error) return falloSorteo(error, "No se pudo armar la audiencia");
  return ok(data);
}, { permiso: "sorteos_administrar", body: filtrosAudiencia });
