/**
 * Una campaña (receta 188).
 *   GET    /api/sorteos/campanas/:id?estado=&q= → { campana, plantilla, personas (hasta 300) }
 *   DELETE /api/sorteos/campanas/:id → borra un borrador, o una campaña terminada o cancelada.
 */
import { withTenant } from "@/lib/api/with-tenant";
import { fail, ok } from "@/lib/api/responses";
import { systemClient } from "@/lib/supabase/clients";
import { arrancarCampana, conConteos } from "@/lib/sorteos/campanas-envio";
import { listarPlantillas } from "@/lib/sorteos/plantillas";
import type { CampanaFila } from "@/modules/sorteos/campanas";
import { idDe } from "@/modules/sorteos/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ESTADOS = ["pendiente", "enviado", "entregado", "leido", "fallido", "cancelado", "respondieron"];

export const GET = withTenant(async (ctx, req) => {
  const id = idDe(req, "campanas");
  if (!id) return fail("Campaña inválida", 400);
  const db = systemClient();
  const { data } = await db.from("campanas").select("*").eq("id", id).eq("empresa_id", ctx.empresaId).maybeSingle();
  if (!data) return fail("No existe esa campaña", 404);
  const [campana] = await conConteos(ctx.empresaId, [data as Omit<CampanaFila, "conteos">]);
  if (campana.estado === "enviando") arrancarCampana(id);
  const u = new URL(req.url);
  const estado = u.searchParams.get("estado");
  const q = (u.searchParams.get("q") ?? "").trim();
  let consulta = db.from("campana_destinatarios").select("id, telefono, nombre, estado, error, enviado_at, respondio_at")
    .eq("campana_id", id).order("id").limit(300);
  if (estado === "respondieron") consulta = consulta.not("respondio_at", "is", null);
  else if (estado === "pendiente") consulta = consulta.in("estado", ["pendiente", "enviando"]);
  else if (estado === "enviado") consulta = consulta.in("estado", ["enviado", "entregado", "leido"]);
  else if (estado && ESTADOS.includes(estado)) consulta = consulta.eq("estado", estado);
  if (q) {
    const dig = q.replace(/\D/g, "");
    consulta = dig.length >= 3 ? consulta.like("telefono", `%${dig}%`) : consulta.ilike("nombre", `%${q.replace(/[%_,()]/g, "")}%`);
  }
  const { data: personas } = await consulta;
  const plantilla = campana.plantilla_id ? (await listarPlantillas(ctx.empresaId)).find((p) => p.id === campana.plantilla_id) ?? null : null;
  return ok({ campana, plantilla, personas: personas ?? [], filtros: (data as { filtros: unknown }).filtros ?? null });
}, { permiso: "sorteos_administrar" });

export const DELETE = withTenant(async (ctx, req) => {
  const id = idDe(req, "campanas");
  if (!id) return fail("Campaña inválida", 400);
  const { data, error } = await systemClient().from("campanas").delete().eq("id", id).eq("empresa_id", ctx.empresaId)
    .in("estado", ["borrador", "terminada", "cancelada"]).select("id");
  if (error) return fail("No se pudo borrar la campaña", 500);
  if (!data?.length) return fail("Solo se borran campañas en borrador, terminadas o canceladas (pausala y cancelala antes)", 409);
  return ok({ id });
}, { permiso: "sorteos_administrar" });
