/**
 * Mandar al bot un chat que atiende una persona: el bot vendedor vuelve a contestar desde el próximo
 * mensaje del cliente (sin finalizar la charla: carrito y pedido en curso siguen). Si el cliente ya
 * escribió y nadie le contestó, el bot le contesta en el momento.
 *   POST /api/conversaciones/[id]/bot → { fila }
 * Deja la nota "🤖 Devuelto al bot" en el hilo: el bot ignora lo que escribió una persona antes de esa nota.
 */
import { withTenant } from "@/lib/api/with-tenant";
import { ok, ERR } from "@/lib/api/responses";
import { systemClient } from "@/lib/supabase/clients";
import { idConversacion, leerResumen } from "@/modules/conversaciones/server";
import { MARCA_DEVUELTO_AL_BOT } from "@/lib/bot-vendedor/aviso-venta";
import { contestarPendiente } from "@/lib/bot-vendedor/bot";

export const dynamic = "force-dynamic";

export const POST = withTenant(async (ctx, req) => {
  const id = idConversacion(req);
  if (!id) return ERR.invalid("Conversación inválida");
  const db = systemClient();
  const { data: conv, error } = await db.from("chat_conversaciones").select("id, etiquetas, estado")
    .eq("id", id).eq("empresa_id", ctx.empresaId).maybeSingle();
  if (error) { console.error("[conversaciones] mandar al bot", error.message); return ERR.server(); }
  if (!conv) return ERR.notFound("Conversación");
  const etiquetas = ((conv as { etiquetas: string[] | null }).etiquetas ?? []).filter((e) => e !== "Pide asesor");
  const ahora = new Date().toISOString();
  const { error: e1 } = await db.from("chat_conversaciones")
    .update({ bot_atiende: true, asignado_id: null, etiquetas, estado: (conv as { estado: string }).estado === "cerrada" ? "abierta" : (conv as { estado: string }).estado, updated_at: ahora })
    .eq("id", id).eq("empresa_id", ctx.empresaId);
  if (e1) { console.error("[conversaciones] mandar al bot", e1.message); return ERR.server(); }
  // El bot vendedor y el de sorteos dejan de considerarlo "en manos de una persona".
  await db.from("bot_vendedor_sesiones").update({ paso: "charla", updated_at: ahora }).eq("conversacion_id", id).eq("paso", "humano");
  await db.from("sorteo_bot_sesiones").update({ paso: "inicio", updated_at: ahora }).eq("conversacion_id", id).eq("paso", "humano").then(() => {}, () => {});
  await ctx.db.insert("chat_mensajes", {
    conversacion_id: id, from_me: true, tipo: "nota", estado_entrega: "enviado", autor_usuario_id: ctx.usuarioId,
    contenido: `${MARCA_DEVUELTO_AL_BOT} por ${ctx.nombre}: el bot vuelve a contestar.`,
  });
  // Lo que el cliente escribió y quedó sin contestar, el bot lo contesta ya (sin esperar al rescate).
  void contestarPendiente(id, null, Date.now(), 0).catch((e) => console.error("[conversaciones] mandar al bot: contestar", (e as Error).message));
  return ok({ fila: await leerResumen(ctx.db, id) });
});
