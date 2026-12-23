/**
 * Un pedido de WhatsApp (receta 172).
 *   POST /api/pedidos-mostrador/whatsapp/<id> { accion: "a_caja" } → pasa a "En caja" hoy, en la sucursal
 *        de quien lo envía; desde ahí lo cobra la caja en Nueva venta como cualquier pedido.
 *   POST { accion: "aprobar_pago" } → la tienda da el pago por bueno a mano (receta 182) y se le avisa
 *        al cliente por WhatsApp que el pedido quedó confirmado (avisar: false → sin mensaje: el equipo ya le
 *        confirmó por su cuenta; igual se cierra el chat como venta).
 * Anular: /api/pedidos-mostrador/<id>/anular, igual que los de mostrador.
 */
import { z } from "zod";
import { withTenant } from "@/lib/api/with-tenant";
import { ok, ERR } from "@/lib/api/responses";
import { falloRpc } from "@/modules/inventario/server/rpc";
import { UUID_RE, idDeRuta, idInvalido } from "@/modules/inventario/server/ids";
import { avisarPagoAprobado } from "@/lib/bot-vendedor/bot";

const cuerpo = z.object({ accion: z.enum(["a_caja", "aprobar_pago"]), avisar: z.boolean().optional() });

export const POST = withTenant(
  async (ctx, req, input) => {
    const id = idDeRuta(req.url, "whatsapp");
    if (!id || !UUID_RE.test(id)) return idInvalido("pedido");
    const aprobar = input.accion === "aprobar_pago";
    const { data, error } = await ctx.db.rpc(aprobar ? "pedido_whatsapp_aprobar_pago" : "pedido_whatsapp_a_caja", { p_id: id });
    if (error) return falloRpc(error);
    if (!data) return ERR.server();
    if (aprobar) {
      const p = data as { id: string; etiqueta: string; whatsapp?: { conversacion_id?: string | null } | null };
      await avisarPagoAprobado(p.whatsapp?.conversacion_id, p.id, p.etiqueta, { mensaje: input.avisar !== false });
    }
    return ok(data);
  },
  { permiso: "pedidos_mostrador", body: cuerpo },
);
