/** POST /api/sorteos/plantillas/sincronizar { canal_id } → trae las plantillas de Meta/YCloud (receta 188). */
import { z } from "zod";
import { withTenant } from "@/lib/api/with-tenant";
import { fail, ok } from "@/lib/api/responses";
import { listarPlantillas, sincronizarPlantillas } from "@/lib/sorteos/plantillas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = withTenant(async (ctx, _req, b) => {
  try {
    const n = await sincronizarPlantillas(ctx.empresaId, b.canal_id);
    return ok({ cantidad: n, plantillas: await listarPlantillas(ctx.empresaId) });
  } catch (e) {
    return fail((e as Error).message || "No se pudieron traer las plantillas", 400);
  }
}, { permiso: "sorteos_administrar", body: z.object({ canal_id: z.string().uuid() }) });
