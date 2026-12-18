/**
 * Traslado entre Sin ubicar / pasillos / estantes de un mismo depósito (receta 193).
 *   POST /api/inventario/ubicaciones/trasladar
 *        { deposito_id, desde_id (null = Sin ubicar), hacia_id (null = Sin ubicar), motivo?, items: [{ producto_id, cantidad }] }
 *        → { numero: "TU-000001", productos }
 */
import { z } from "zod";
import { withTenant } from "@/lib/api/with-tenant";
import { ok } from "@/lib/api/responses";
import { falloRpc } from "@/modules/inventario/server/rpc";

const cuerpo = z.object({
  deposito_id: z.string().uuid("Elegí el depósito"),
  desde_id: z.string().uuid().nullish(),
  hacia_id: z.string().uuid().nullish(),
  motivo: z.string().trim().max(200).nullish(),
  items: z.array(z.object({
    producto_id: z.string().uuid(),
    cantidad: z.coerce.number().positive("Las cantidades tienen que ser mayores a cero"),
  })).min(1, "Agregá al menos un producto").max(500),
});

export const POST = withTenant(
  async (ctx, _req, input) => {
    const { data, error } = await ctx.db.rpc("trasladar_ubicacion", { p: input });
    if (error) return falloRpc(error);
    return ok(data);
  },
  { permiso: "crear_traslados", body: cuerpo },
);
