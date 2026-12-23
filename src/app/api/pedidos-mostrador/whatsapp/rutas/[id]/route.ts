/**
 * Una hoja de ruta (receta 196).
 *   POST { accion: "anular" } → lo que no salió vuelve a "Por preparar"; lo que iba en camino queda no entregado.
 *   POST { accion: "mover", pedido_id, a: "arriba" | "abajo" | "final" } → cambia el orden de una entrega que no salió.
 *   POST { accion: "agregar", pedidos: [ids], ordenar } → suma pedidos a la ruta en curso (sin anularla).
 *   POST { accion: "comentar", pedido_id?, texto } → comentario para el delivery (receta 204): de la entrega,
 *        o de toda la ruta sin pedido_id. Vacío lo borra.
 */
import { z } from "zod";
import { withTenant } from "@/lib/api/with-tenant";
import { ok, fail } from "@/lib/api/responses";
import { UUID_RE, idDeRuta } from "@/modules/inventario/server/ids";
import { agregarARuta, anularRuta, comentarRuta, moverParada } from "@/lib/entregas/rutas";

const cuerpo = z.discriminatedUnion("accion", [
  z.object({ accion: z.literal("anular") }),
  z.object({ accion: z.literal("mover"), pedido_id: z.string().uuid(), a: z.enum(["arriba", "abajo", "final"]) }),
  z.object({ accion: z.literal("agregar"), pedidos: z.array(z.string().uuid()).min(1, "Elegí al menos un pedido").max(60), ordenar: z.boolean().default(true) }),
  z.object({ accion: z.literal("comentar"), pedido_id: z.string().uuid().nullish(), texto: z.string().max(500) }),
]);

export const POST = withTenant(
  async (ctx, req, input) => {
    const id = idDeRuta(req.url, "rutas");
    if (!id || !UUID_RE.test(id)) return fail("Ruta inválida", 400);
    if (input.accion === "agregar") {
      const e = await agregarARuta(ctx.empresaId, id, input.pedidos, input.ordenar, async (pid) => {
        const { error } = await ctx.db.rpc("pedido_whatsapp_a_caja", { p_id: pid });
        return error ? error.message.replace(/^.*?:\s*/, "") || "No se pudo pasar a caja" : null;
      });
      return e ? fail(e, 409) : ok({ agregado: true });
    }
    if (input.accion === "comentar") {
      const e = await comentarRuta(ctx.empresaId, id, input.pedido_id ?? null, input.texto);
      return e ? fail(e, 409) : ok({ guardado: true });
    }
    if (input.accion === "mover") {
      const e = await moverParada(ctx.empresaId, id, input.pedido_id, input.a);
      return e ? fail(e, 409) : ok({ movido: true });
    }
    const error = await anularRuta(ctx.empresaId, id);
    return error ? fail(error, 409) : ok({ anulada: true });
  },
  { permiso: "pedidos_mostrador", body: cuerpo },
);
