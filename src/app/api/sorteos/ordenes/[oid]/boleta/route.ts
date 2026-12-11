/**
 * GET /api/sorteos/ordenes/<oid>/boleta → la boleta en imagen (JPEG) de una compra confirmada: la
 * misma que recibe el comprador por WhatsApp. `?descargar=1` la baja como archivo.
 */
import { withTenant } from "@/lib/api/with-tenant";
import { fail } from "@/lib/api/responses";
import { boletaDeOrden } from "@/lib/sorteos/boleta";
import { urlBase } from "@/lib/usuarios/cuentas";
import { falloSorteo, idDe } from "@/modules/sorteos/server";

export const dynamic = "force-dynamic";

export const GET = withTenant(async (ctx, req) => {
  const id = idDe(req, "ordenes");
  if (!id) return fail("Compra inválida", 400);
  // Que la compra sea de esta empresa y el perfil la pueda ver (la base lo exige).
  const { data, error } = await ctx.db.rpc<{ estado: string }>("sorteo_orden", { p_id: id });
  if (error || !data) return falloSorteo(error ?? { message: "" }, "No se pudo leer la compra");
  if (data.estado !== "confirmada") return fail("La boleta sale cuando la compra está confirmada", 409);
  const b = await boletaDeOrden(ctx.empresaId, id, urlBase(req));
  if (!b) return fail("No se pudo armar la boleta", 400);
  const descargar = new URL(req.url).searchParams.get("descargar") === "1";
  return new Response(new Uint8Array(b.datos), {
    headers: {
      "Content-Type": "image/jpeg",
      "Cache-Control": "private, no-store",
      "Content-Disposition": `${descargar ? "attachment" : "inline"}; filename="${b.nombre}"`,
    },
  });
}, { permiso: "sorteos_vender" });
