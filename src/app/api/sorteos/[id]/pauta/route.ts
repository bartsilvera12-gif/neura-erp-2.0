/** GET /api/sorteos/<id>/pauta → ventas atribuidas a cada anuncio de Meta (receta 185). */
import { withTenant } from "@/lib/api/with-tenant";
import { fail, ok } from "@/lib/api/responses";
import { falloSorteo, idDe } from "@/modules/sorteos/server";

export const dynamic = "force-dynamic";

export const GET = withTenant(async (ctx, req) => {
  const id = idDe(req, "sorteos");
  if (!id) return fail("Sorteo inválido", 400);
  const { data, error } = await ctx.db.rpc("sorteo_pauta", { p_sorteo: id });
  if (error) return falloSorteo(error, "No se pudo leer la pauta");
  return ok(data);
}, { permiso: "sorteos_administrar" });
