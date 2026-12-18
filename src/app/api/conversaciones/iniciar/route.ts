/**
 * Receta 194: abrir desde el ERP la conversación de WhatsApp de un teléfono (canal por QR).
 *   GET  /api/conversaciones/iniciar → { disponible }  (¿hay un WhatsApp por QR activo?)
 *   POST /api/conversaciones/iniciar { telefono, nombre? } → { id }
 * La usan los botones "WhatsApp" de la Agenda, Mis entregas y Recompra: con canal por QR abren
 * el chat en Omnicanal; sin canal siguen abriendo wa.me.
 */
import { z } from "zod";
import { withTenant } from "@/lib/api/with-tenant";
import { ok, fail, ERR } from "@/lib/api/responses";

export const dynamic = "force-dynamic";

export const GET = withTenant(async (ctx) => {
  const { data, error } = await ctx.db.rpc<string | null>("chat_whatsapp_qr", {});
  if (error) {
    console.error("[conversaciones] iniciar/disponible", error.message);
    return ok({ disponible: false });
  }
  return ok({ disponible: !!data });
});

const cuerpo = z.object({ telefono: z.string().trim().min(5).max(40), nombre: z.string().trim().max(120).nullish() });

export const POST = withTenant(
  async (ctx, _req, input) => {
    const { data, error } = await ctx.db.rpc<string>("chat_iniciar", { p_telefono: input.telefono, p_nombre: input.nombre ?? null });
    if (error) {
      if (/Teléfono inválido|No hay un WhatsApp/.test(error.message)) return fail(error.message, 409, "sin_canal");
      if (/Sin permiso/.test(error.message)) return ERR.forbidden();
      console.error("[conversaciones] iniciar", error.message);
      return ERR.server();
    }
    return ok({ id: data });
  },
  { body: cuerpo },
);
