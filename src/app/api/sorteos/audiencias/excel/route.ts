/** POST /api/sorteos/audiencias/excel → la audiencia completa (hasta 15.000) en Excel (receta 187). */
import { withTenant } from "@/lib/api/with-tenant";
import { buildXlsx, hoja, xlsxHeaders } from "@/lib/excel/xlsx";
import { filtrosAudiencia, parametrosAudiencia, type ResultadoAudiencia } from "@/modules/sorteos/audiencias";
import { falloSorteo } from "@/modules/sorteos/server";

export const dynamic = "force-dynamic";

export const POST = withTenant(async (ctx, _req, body) => {
  const { data, error } = await ctx.db.rpc<ResultadoAudiencia>("sorteo_audiencia", { p: parametrosAudiencia(body) });
  if (error || !data) return falloSorteo(error ?? { message: "" }, "No se pudo armar la audiencia");
  const fecha = (v: string | null) => (v ? new Date(v) : null);
  const xlsx = buildXlsx([
    hoja("Audiencia", data.filas, [
      { header: "telefono", value: (f) => f.telefono, width: 16 },
      { header: "nombre", value: (f) => f.nombre ?? "", width: 28 },
      { header: "origen", value: (f) => f.origen ?? "", width: 26 },
      { header: "detalle", value: (f) => f.detalle ?? "", width: 30 },
      { header: "ultima_actividad", value: (f) => fecha(f.ultimo), width: 20 },
    ]),
  ]);
  const hoy = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 16).replace(/[-:T]/g, "");
  return new Response(new Uint8Array(xlsx), { headers: xlsxHeaders(`audiencia-${hoy}`) });
}, { permiso: "sorteos_administrar", body: filtrosAudiencia });
