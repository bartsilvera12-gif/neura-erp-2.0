/**
 * Tomar un chat que atiende el bot (receta 190): pasa a los asesores, queda asignado a quien lo
 * toma (si no tenía asesor) y el bot de sorteos deja de contestar.
 *   POST /api/conversaciones/[id]/tomar → { fila }
 */
import { withTenant } from "@/lib/api/with-tenant";
import { ok, ERR } from "@/lib/api/responses";
import { idConversacion, leerResumen } from "@/modules/conversaciones/server";

export const dynamic = "force-dynamic";

export const POST = withTenant(async (ctx, req) => {
  const id = idConversacion(req);
  if (!id) return ERR.invalid("Conversación inválida");
  const { error } = await ctx.db.rpc("chat_tomar_de_bot", { p_conversacion: id });
  if (error) {
    console.error("[conversaciones] tomar", error.message);
    return /No existe/.test(error.message) ? ERR.notFound("Conversación") : ERR.server();
  }
  return ok({ fila: await leerResumen(ctx.db, id) });
});
