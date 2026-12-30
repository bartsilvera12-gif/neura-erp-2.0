/**
 * Un pedido de WhatsApp (receta 172).
 *   POST /api/pedidos-mostrador/whatsapp/<id> { accion: "a_caja" } → pasa a "En caja" hoy, en la sucursal
 *        de quien lo envía; desde ahí lo cobra la caja en Nueva venta como cualquier pedido.
 *   POST { accion: "aprobar_pago" } → la tienda da el pago por bueno a mano (receta 182) y se le avisa
 *        al cliente por WhatsApp que el pedido quedó confirmado (avisar: false → sin mensaje: el equipo ya le
 *        confirmó por su cuenta; igual se cierra el chat como venta).
 *   POST { accion: "a_preparar" } → de Caja vuelve a "Por preparar" (sin cobrar), para mandarlo a reparto.
 *   POST { accion: "entregado" | "no_entregado" } → lo marca (o desmarca) como entregado a mano (receta 207),
 *        desde cualquier columna del tablero.
 * Anular: /api/pedidos-mostrador/<id>/anular, igual que los de mostrador.
 */
import { z } from "zod";
import { withTenant } from "@/lib/api/with-tenant";
import { ok, fail, ERR } from "@/lib/api/responses";
import { falloRpc } from "@/modules/inventario/server/rpc";
import { UUID_RE, idDeRuta, idInvalido } from "@/modules/inventario/server/ids";
import { avisarPagoAprobado } from "@/lib/bot-vendedor/bot";
import { systemClient } from "@/lib/supabase/clients";

const cuerpo = z.object({ accion: z.enum(["a_caja", "aprobar_pago", "a_preparar", "entregado", "no_entregado"]), avisar: z.boolean().optional() });

export const POST = withTenant(
  async (ctx, req, input) => {
    const id = idDeRuta(req.url, "whatsapp");
    if (!id || !UUID_RE.test(id)) return idInvalido("pedido");
    if (input.accion === "entregado" || input.accion === "no_entregado") {
      const si = input.accion === "entregado";
      const { data, error } = await systemClient().from("pedidos_mostrador")
        .update({ entregado_at: si ? new Date().toISOString() : null, entregado_por_nombre: si ? ctx.nombre || null : null, updated_at: new Date().toISOString() })
        .eq("empresa_id", ctx.empresaId).eq("id", id).eq("origen", "whatsapp").neq("estado", "anulado").select("id");
      if (error) return /entregado_at/.test(error.message) ? fail("Falta la receta 207 (entregado a mano) en la base", 409) : ERR.server();
      if (!data?.length) return fail("Ese pedido no existe o está anulado", 409);
      return ok({ id });
    }
    // De Caja a "Por preparar" (ej. para mandarlo en una hoja de ruta): solo los de WhatsApp sin cobrar.
    if (input.accion === "a_preparar") {
      const { data, error } = await systemClient().from("pedidos_mostrador").update({ estado: "whatsapp", updated_at: new Date().toISOString() })
        .eq("empresa_id", ctx.empresaId).eq("id", id).eq("origen", "whatsapp").eq("estado", "en_caja").select("id");
      if (error) return ERR.server();
      if (!data?.length) return fail("Ese pedido ya no está en caja (¿ya se cobró?)", 409);
      return ok({ id });
    }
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
