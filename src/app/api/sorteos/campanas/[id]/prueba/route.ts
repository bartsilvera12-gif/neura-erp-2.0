/** POST /api/sorteos/campanas/:id/prueba { telefono } → manda el mensaje de la campaña a un número de prueba (receta 188). */
import { z } from "zod";
import { withTenant } from "@/lib/api/with-tenant";
import { fail, ok } from "@/lib/api/responses";
import { systemClient } from "@/lib/supabase/clients";
import { plantillaPara, prepararEnvio } from "@/lib/sorteos/campanas-envio";
import { conectorPara } from "@/modules/conversaciones/conectores";
import { idDe } from "@/modules/sorteos/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = withTenant(async (ctx, req, { telefono }) => {
  const id = idDe(req, "campanas");
  if (!id) return fail("Campaña inválida", 400);
  const { data } = await systemClient().from("campanas").select("*").eq("id", id).eq("empresa_id", ctx.empresaId).maybeSingle();
  if (!data) return fail("No existe esa campaña", 404);
  let d = telefono.replace(/\D/g, "").replace(/^595/, "").replace(/^0+/, "");
  if (d.length < 6) return fail("Escribí un número de celular", 422, "invalid_input");
  d = `595${d}`;
  try {
    const c = data as Parameters<typeof prepararEnvio>[0];
    const prep = await prepararEnvio(c);
    await conectorPara(prep.canal.proveedor).enviarPlantilla(
      { canal: prep.canal, telefono: d, externoContacto: null },
      plantillaPara(c, prep, { telefono: d, nombre: ctx.nombre ?? "Prueba", datos: { detalle: "3 bol. · Gs 30.000" } }),
    );
  } catch (e) {
    return fail((e as Error).message || "No se pudo mandar la prueba", 400);
  }
  return ok({ telefono: d });
}, { permiso: "sorteos_administrar", body: z.object({ telefono: z.string().max(30) }) });
