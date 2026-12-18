/**
 * Lo que hay en un lugar del depósito (receta 193).
 *   GET /api/inventario/ubicaciones/contenido?deposito_id=…&ubicacion_id=…
 *       sin ubicacion_id → lo "Sin ubicar" del depósito; pasillo → el pasillo y sus estantes.
 *   → [{ producto_id, nombre, sku, ubicacion_id, ubicacion, cantidad, costo }]
 */
import { withTenant } from "@/lib/api/with-tenant";
import { ok, fail } from "@/lib/api/responses";
import { falloRpc } from "@/modules/inventario/server/rpc";

const UUID = /^[0-9a-f-]{36}$/i;

export const GET = withTenant(async (ctx, req) => {
  const q = new URL(req.url).searchParams;
  const dep = q.get("deposito_id") ?? "";
  const ubic = q.get("ubicacion_id") || null;
  if (!UUID.test(dep) || (ubic && !UUID.test(ubic))) return fail("Depósito o ubicación inválidos", 422);
  const { data, error } = await ctx.db.rpc("ubicacion_contenido", { p_deposito: dep, p_ubicacion: ubic });
  if (error) return falloRpc(error);
  return ok(data ?? []);
});
