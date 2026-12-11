/**
 * Plantillas de WhatsApp (receta 188).
 *   GET  /api/sorteos/plantillas → { plantillas, canales } (canales de la API oficial de la empresa)
 *   POST /api/sorteos/plantillas → crea una y la manda a revisión de Meta. Body: nuevaPlantilla.
 */
import { withTenant } from "@/lib/api/with-tenant";
import { fail, ok } from "@/lib/api/responses";
import { systemClient } from "@/lib/supabase/clients";
import { crearPlantilla, listarPlantillas } from "@/lib/sorteos/plantillas";
import { nuevaPlantilla, problemaPlantilla } from "@/modules/sorteos/campanas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withTenant(async (ctx) => {
  const [plantillas, { data: canales }] = await Promise.all([
    listarPlantillas(ctx.empresaId),
    systemClient().from("chat_canales").select("id, nombre, proveedor, activo").eq("empresa_id", ctx.empresaId)
      .eq("tipo", "whatsapp").in("proveedor", ["meta", "ycloud", "simulador"]).order("created_at"),
  ]);
  return ok({ plantillas, canales: canales ?? [] });
}, { permiso: "sorteos_administrar" });

export const POST = withTenant(async (ctx, _req, body) => {
  const problema = problemaPlantilla(body);
  if (problema) return fail(problema, 422, "invalid_input");
  try {
    await crearPlantilla(ctx.empresaId, body);
  } catch (e) {
    return fail((e as Error).message || "No se pudo crear la plantilla", 400);
  }
  return ok(await listarPlantillas(ctx.empresaId));
}, { permiso: "sorteos_administrar", body: nuevaPlantilla });
