/**
 * POST /api/sorteos/campanas/:id/accion { accion } (receta 188)
 *   lanzar / reanudar → enviando (revisa antes canal, plantilla aprobada y encabezado)
 *   pausar            → pausada (lo que está en el aire termina; el resto espera)
 *   cancelar          → cancelada (los que faltaban no se mandan)
 */
import { withTenant } from "@/lib/api/with-tenant";
import { fail, ok } from "@/lib/api/responses";
import { systemClient } from "@/lib/supabase/clients";
import { arrancarCampana, prepararEnvio } from "@/lib/sorteos/campanas-envio";
import { accionCampana } from "@/modules/sorteos/campanas";
import { idDe } from "@/modules/sorteos/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = withTenant(async (ctx, req, { accion }) => {
  const id = idDe(req, "campanas");
  if (!id) return fail("Campaña inválida", 400);
  const db = systemClient();
  const { data } = await db.from("campanas").select("*").eq("id", id).eq("empresa_id", ctx.empresaId).maybeSingle();
  const c = data as ({ estado: string; iniciada_at: string | null } & Parameters<typeof prepararEnvio>[0]) | null;
  if (!c) return fail("No existe esa campaña", 404);

  if (accion === "lanzar" || accion === "reanudar") {
    if (!["borrador", "pausada"].includes(c.estado)) return fail("La campaña ya se está enviando o terminó", 409);
    try { await prepararEnvio(c); } catch (e) { return fail((e as Error).message, 422); }
    const { error } = await db.from("campanas").update({ estado: "enviando", ultimo_error: null, iniciada_at: c.iniciada_at ?? new Date().toISOString() })
      .eq("id", id).in("estado", ["borrador", "pausada"]);
    if (error) return fail("No se pudo lanzar la campaña", 500);
    arrancarCampana(id);
  } else if (accion === "pausar") {
    if (c.estado !== "enviando") return fail("La campaña no se está enviando", 409);
    await db.from("campanas").update({ estado: "pausada" }).eq("id", id).eq("estado", "enviando");
  } else {
    if (!["borrador", "enviando", "pausada"].includes(c.estado)) return fail("La campaña ya terminó", 409);
    await db.from("campanas").update({ estado: "cancelada", terminada_at: new Date().toISOString() }).eq("id", id);
    await db.from("campana_destinatarios").update({ estado: "cancelado" }).eq("campana_id", id).eq("estado", "pendiente");
  }
  return ok({ id });
}, { permiso: "sorteos_administrar", body: accionCampana });
