/**
 * Hojas de ruta del delivery (receta 196) — Caja › Pedidos de WhatsApp.
 *   POST { pedidos: [ids], repartidor_id | repartidor (nombre), telefono?, ordenar, partida? } → arma la ruta;
 *        le aparece sola al delivery en su página fija (/delivery/<token>, receta 198). Lo que estaba "por preparar" pasa a caja, como con "Enviar a caja".
 */
import { z } from "zod";
import { withTenant } from "@/lib/api/with-tenant";
import { ok, fail } from "@/lib/api/responses";
import { urlBase } from "@/lib/usuarios/cuentas";
import { crearRuta } from "@/lib/entregas/rutas";

const cuerpo = z.object({
  pedidos: z.array(z.string().uuid()).min(1, "Elegí al menos un pedido").max(60),
  repartidor_id: z.string().uuid().nullish(),
  repartidor: z.string().trim().max(80).optional(),
  telefono: z.string().trim().max(30).nullish(),
  ordenar: z.boolean().default(true),
  /** Desde dónde sale el delivery (receta 203): las paradas se ordenan desde ahí. */
  partida: z.object({ nombre: z.string().trim().min(1).max(60), lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).nullish(),
});

export const POST = withTenant(
  async (ctx, req, input) => {
    const r = await crearRuta(ctx.empresaId, { id: ctx.usuarioId, nombre: ctx.nombre }, input, async (id) => {
      const { error } = await ctx.db.rpc("pedido_whatsapp_a_caja", { p_id: id });
      return error ? error.message.replace(/^.*?:\s*/, "") || "No se pudo pasar a caja" : null;
    });
    if (!r.ok) return fail(r.mensaje, 409);
    return ok({ ruta: r.ruta, link: `${urlBase(req)}/ruta/${r.ruta.token}` });
  },
  { permiso: "pedidos_mostrador", body: cuerpo },
);
