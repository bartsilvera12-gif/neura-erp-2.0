/**
 * Panel de control de deliverys — Caja › Deliverys en vivo.
 *   GET → { rutas }: las rutas en curso y las de hoy, con la posición en vivo de cada delivery y el
 *         detalle de cada entrega (estado, horarios, cliente, dirección, cobro, comentarios).
 */
import { withTenant } from "@/lib/api/with-tenant";
import { ok } from "@/lib/api/responses";
import { urlBase } from "@/lib/usuarios/cuentas";
import { panelDeliverys } from "@/lib/entregas/rutas";

export const dynamic = "force-dynamic";

export const GET = withTenant(
  async (ctx, req) => ok({ rutas: await panelDeliverys(ctx.empresaId, urlBase(req)), ahora: new Date().toISOString() }, { headers: { "Cache-Control": "no-store" } }),
  { permiso: "pedidos_mostrador" },
);
