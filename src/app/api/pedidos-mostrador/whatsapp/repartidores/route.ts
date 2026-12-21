/**
 * Deliverys (receta 198) — Caja › Pedidos de WhatsApp.
 *   POST { id?, nombre?, telefono?, activo?, regenerar? } → alta o cambio. `regenerar` = link nuevo.
 *        Devuelve el delivery con el link de su página fija (/delivery/<token>).
 */
import { z } from "zod";
import { withTenant } from "@/lib/api/with-tenant";
import { ok, fail } from "@/lib/api/responses";
import { urlBase } from "@/lib/usuarios/cuentas";
import { guardarRepartidor } from "@/lib/entregas/rutas";

const cuerpo = z.object({
  id: z.string().uuid().nullish(),
  nombre: z.string().trim().min(1, "Poné el nombre").max(80).optional(),
  telefono: z.string().trim().max(30).nullish(),
  activo: z.boolean().optional(),
  regenerar: z.boolean().optional(),
});

export const POST = withTenant(
  async (ctx, req, input) => {
    if (!input.id && !input.nombre) return fail("Poné el nombre del delivery", 422);
    const r = await guardarRepartidor(ctx.empresaId, input);
    if (!r.ok) return fail(r.mensaje, 409);
    const { token, ...rep } = r.repartidor;
    return ok({ ...rep, link: `${urlBase(req)}/delivery/${token}` });
  },
  { permiso: "pedidos_mostrador", body: cuerpo },
);
