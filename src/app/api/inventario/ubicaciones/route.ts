/**
 * Pasillos y estantes de cada depósito (Inventario › Depósitos). recetas 192 y 193.
 *   GET  /api/inventario/ubicaciones → { ubicaciones: [{ id, deposito_id, parent_id, nombre, activo, unidades, productos }],
 *                                        sin_ubicar: [{ deposito_id, unidades, productos }] }
 *        parent_id null = pasillo; con parent_id = estante de ese pasillo.
 *   POST /api/inventario/ubicaciones { id?, deposito_id, parent_id?, nombre, activo? } → { id }
 *        alta / renombrar / desactivar (ADMIN, guardar_ubicacion).
 */
import { z } from "zod";
import { withTenant } from "@/lib/api/with-tenant";
import { ok } from "@/lib/api/responses";
import { falloRpc } from "@/modules/inventario/server/rpc";

export const GET = withTenant(async (ctx) => {
  const { data, error } = await ctx.db.rpc("ubicaciones_listado", {});
  if (error) return falloRpc(error);
  return ok(data ?? { ubicaciones: [], sin_ubicar: [] });
});

const cuerpo = z.object({
  id: z.string().uuid().nullish(),
  deposito_id: z.string().uuid("Elegí el depósito"),
  parent_id: z.string().uuid().nullish(),
  nombre: z.string().trim().min(1, "Escribí el nombre").max(20, "El nombre es muy largo (hasta 20 letras)"),
  activo: z.boolean().default(true),
});

export const POST = withTenant(
  async (ctx, _req, input) => {
    const { data, error } = await ctx.db.rpc("guardar_ubicacion", { p: input });
    if (error) return falloRpc(error);
    return ok(data);
  },
  { permiso: "configuracion", body: cuerpo },
);
