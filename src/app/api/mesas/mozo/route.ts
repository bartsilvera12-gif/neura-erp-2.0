/**
 * Receta 179: las mesas que el mozo puede atender, para cargar un pedido desde el ERP
 * (/caja/mesas/cargar). Solo las activas de la sucursal del perfil, con su cuenta abierta.
 *   GET /api/mesas/mozo → { ahora, mesas: [{ id, nombre, zona, sucursal_nombre, cuenta_total, … }] }
 * La base exige "Atender pedidos de mesas" y recorta a la sucursal del perfil.
 */
import { withTenant } from "@/lib/api/with-tenant";
import { ok, ERR } from "@/lib/api/responses";
import { falloRpc } from "@/modules/inventario/server/rpc";
import { faltaFuncion } from "@/modules/inventario/server/ids";

export const GET = withTenant(
  async (ctx) => {
    const { data, error } = await ctx.db.rpc("mesas_mozo_listar");
    if (error) {
      if (faltaFuncion(error)) return ERR.invalid("Falta aplicar la receta 179 en la base de este cliente.");
      return falloRpc(error);
    }
    if (!data) return ERR.server();
    return ok(data, { headers: { "Cache-Control": "no-store" } });
  },
  { permiso: "pedidos_mesas" },
);
