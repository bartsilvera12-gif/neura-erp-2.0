/**
 * Campañas de WhatsApp (receta 188).
 *   GET  /api/sorteos/campanas → últimas 100 campañas con sus conteos (y retoma las que estaban enviando)
 *   POST /api/sorteos/campanas → crea una campaña en borrador con sus destinatarios. Body: nuevaCampana.
 *        Las personas salen de una audiencia (receta 187) o de una lista importada (Excel).
 */
import { withTenant } from "@/lib/api/with-tenant";
import { fail, ok } from "@/lib/api/responses";
import { systemClient } from "@/lib/supabase/clients";
import { conConteos, reanudarCampanas } from "@/lib/sorteos/campanas-envio";
import { parametrosAudiencia, type ResultadoAudiencia } from "@/modules/sorteos/audiencias";
import { nuevaCampana, type CampanaFila } from "@/modules/sorteos/campanas";
import { falloSorteo } from "@/modules/sorteos/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const COLS = "id, nombre, estado, canal_id, plantilla_id, plantilla_nombre, idioma, variables, encabezado_url, encabezado_path, ritmo, ultimo_error, created_at, iniciada_at, terminada_at";


export const GET = withTenant(async (ctx) => {
  await reanudarCampanas(ctx.empresaId).catch(() => {});
  const { data, error } = await systemClient().from("campanas").select(COLS).eq("empresa_id", ctx.empresaId)
    .order("created_at", { ascending: false }).limit(100);
  if (error) return fail("No se pudieron leer las campañas", 500);
  return ok(await conConteos(ctx.empresaId, (data ?? []) as Omit<CampanaFila, "conteos">[]));
}, { permiso: "sorteos_administrar" });

/** Teléfono importado → 595… (acepta 0981…, 981…, +595 981…). null si no parece un celular. */
function telefono595(v: string): string | null {
  let d = v.replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.startsWith("595")) d = d.slice(3);
  d = d.replace(/^0+/, "");
  if (d.length < 6 || d.length > 12) return null;
  return `595${d}`;
}

export const POST = withTenant(async (ctx, _req, b) => {
  const db = systemClient();
  const { data: pl } = await db.from("campana_plantillas").select("id, canal_id, nombre, idioma, variables, encabezado")
    .eq("id", b.plantilla_id).eq("empresa_id", ctx.empresaId).maybeSingle();
  const p = pl as { id: string; canal_id: string; nombre: string; idioma: string; variables: number; encabezado: string } | null;
  if (!p) return fail("No existe esa plantilla", 404);
  const variables = b.variables.slice(0, p.variables);
  if (variables.length < p.variables || variables.some((v) => !v.trim())) return fail("Completá todas las variables del mensaje", 422, "invalid_input");
  const conMedia = ["imagen", "video", "documento"].includes(p.encabezado);
  if (conMedia && !b.encabezado_path && !b.encabezado_url) return fail("La plantilla lleva foto, video o PDF: subilo", 422, "invalid_input");
  if (b.encabezado_path && !b.encabezado_path.startsWith(`${ctx.empresaId}/`)) return fail("Archivo inválido", 422, "invalid_input");

  // Personas: audiencia (con los permisos del usuario) o lista importada.
  type Persona = { telefono: string; tel_nacional: string; nombre: string | null; datos: Record<string, unknown> };
  const personas = new Map<string, Persona>();
  const sumar = (tel: string | null, nombre: string | null | undefined, datos: Record<string, unknown>) => {
    if (!tel) return;
    const nac = tel.slice(3);
    if (!personas.has(nac)) personas.set(nac, { telefono: tel, tel_nacional: nac, nombre: nombre?.trim() || null, datos });
  };
  if (b.audiencia) {
    const { data, error } = await ctx.db.rpc<ResultadoAudiencia>("sorteo_audiencia", { p: parametrosAudiencia(b.audiencia) });
    if (error || !data) return falloSorteo(error ?? { message: "" }, "No se pudo armar la audiencia");
    for (const f of data.filas) sumar(telefono595(f.telefono), f.nombre, { detalle: f.detalle, origen: f.origen });
  }
  for (const f of b.personas ?? []) sumar(telefono595(f.telefono), f.nombre, { ...(f.datos ?? {}) });
  if (!personas.size) return fail("La campaña no tiene a nadie: revisá la audiencia o la lista", 422, "invalid_input");
  if (personas.size > 15000) return fail("Hasta 15.000 personas por campaña", 422, "invalid_input");

  const { data: c, error } = await db.from("campanas").insert({
    empresa_id: ctx.empresaId, nombre: b.nombre, canal_id: p.canal_id, plantilla_id: p.id, plantilla_nombre: p.nombre, idioma: p.idioma,
    variables, encabezado_url: conMedia ? b.encabezado_url ?? null : null, encabezado_path: conMedia ? b.encabezado_path ?? null : null,
    filtros: b.audiencia ?? { importada: true }, ritmo: b.ritmo, creado_por: ctx.usuarioId,
  }).select("id").single();
  if (error || !c) return fail("No se pudo crear la campaña", 500);
  const id = (c as { id: string }).id;
  const filas = [...personas.values()].map((x) => ({ ...x, empresa_id: ctx.empresaId, campana_id: id }));
  for (let i = 0; i < filas.length; i += 1000) {
    const { error: e } = await db.from("campana_destinatarios").insert(filas.slice(i, i + 1000));
    if (e) {
      await db.from("campanas").delete().eq("id", id);
      return fail("No se pudieron guardar las personas de la campaña", 500);
    }
  }
  return ok({ id, total: filas.length });
}, { permiso: "sorteos_administrar", body: nuevaCampana });
