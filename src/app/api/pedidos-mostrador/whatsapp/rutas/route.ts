/**
 * Hojas de ruta del delivery (receta 196) — Caja › Pedidos de WhatsApp.
 *   POST { pedidos: [ids], repartidor, telefono?, ordenar } → arma la ruta y devuelve su link
 *        (/ruta/<token>). Lo que estaba "por preparar" pasa a caja, como con "Enviar a caja".
 */
import { z } from "zod";
import { withTenant } from "@/lib/api/with-tenant";
import { ok, fail } from "@/lib/api/responses";
import { urlBase } from "@/lib/usuarios/cuentas";
import { crearRuta } from "@/lib/entregas/rutas";

const cuerpo = z.object({
  pedidos: z.array(z.string().uuid()).min(1, "Elegí al menos un pedido").max(60),
  repartidor: z.string().trim().min(1, "Poné el nombre del delivery").max(80),
  telefono: z.string().trim().max(30).nullish(),
  ordenar: z.boolean().default(true),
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
