/**
 * Pedidos que tomó el bot vendedor por WhatsApp (receta 172) — Caja › Pedidos de WhatsApp.
 *   GET → los que esperan ("Por preparar") y los de WhatsApp de los últimos 7 días, con el link
 *         firmado al comprobante de transferencia (si lo mandaron). Nivel distinto de Vendedor.
 *         Con la receta 196: la entrega de cada pedido (ruta y estado), las hojas de ruta recientes y
 *         los deliverys ya usados.
 */
import { withTenant } from "@/lib/api/with-tenant";
import { ok, ERR } from "@/lib/api/responses";
import { falloRpc } from "@/modules/inventario/server/rpc";
import { firmarAdjuntosChat } from "@/lib/conversaciones/servidor";
import { urlBase } from "@/lib/usuarios/cuentas";
import { entregasDePedidos, listarRutas, listarRepartidores, type EntregaDePedido } from "@/lib/entregas/rutas";

export const dynamic = "force-dynamic";

type Fila = { id: string; entregado?: { at: string; por: string | null } | null; encomienda?: Record<string, unknown> | null; entrega_ruta?: EntregaDePedido | null; whatsapp?: { comprobante_path?: string | null; comprobante_url?: string | null } | null };

export const GET = withTenant(
  async (ctx, req) => {
    const { data, error } = await ctx.db.rpc("pedidos_whatsapp_listar", {});
    if (error) return falloRpc(error);
    if (!data) return ERR.server();
    const lista = data as { ahora: string; pedidos: Fila[] };
    const paths = lista.pedidos.map((p) => p.whatsapp?.comprobante_path).filter((x): x is string => !!x);
    const urls = paths.length ? await firmarAdjuntosChat(ctx.empresaId, paths) : new Map<string, string>();
    for (const p of lista.pedidos) if (p.whatsapp?.comprobante_path) p.whatsapp.comprobante_url = urls.get(p.whatsapp.comprobante_path) ?? null;
    const [entregas, rutas, repartidores] = await Promise.all([
      entregasDePedidos(ctx.empresaId, lista.pedidos.map((p) => p.id)),
      listarRutas(ctx.empresaId),
      listarRepartidores(ctx.empresaId),
    ]);
    for (const p of lista.pedidos) p.entrega_ruta = entregas.get(p.id) ?? null;
    // Receta 201: las encomiendas (transportadora) no salen con el delivery. Sin la receta, la columna no existe.
    if (lista.pedidos.length) {
      const { data: enc } = await ctx.db.select("pedidos_mostrador", "id, encomienda").in("id", lista.pedidos.map((p) => p.id)).not("encomienda", "is", null);
      const porId = new Map(((enc ?? []) as unknown as { id: string; encomienda: Record<string, unknown> }[]).map((e) => [e.id, e.encomienda]));
      for (const p of lista.pedidos) p.encomienda = porId.get(p.id) ?? null;
      // Receta 207: entregados a mano. Sin la receta, la columna no existe y no se marca nada.
      const { data: ent, error: eEnt } = await ctx.db.select("pedidos_mostrador", "id, entregado_at, entregado_por_nombre").in("id", lista.pedidos.map((p) => p.id)).not("entregado_at", "is", null);
      if (!eEnt) {
        const entId = new Map(((ent ?? []) as unknown as { id: string; entregado_at: string; entregado_por_nombre: string | null }[]).map((e) => [e.id, { at: e.entregado_at, por: e.entregado_por_nombre }]));
        for (const p of lista.pedidos) p.entregado = entId.get(p.id) ?? null;
      }
    }
    const base = urlBase(req);
    // Una sola página por delivery: el link de la ruta abre la página fija de su delivery.
    const tokenRep = new Map(repartidores.filter((x) => x.activo).map((x) => [x.id, x.token]));
    const conLink = rutas.map(({ token, ...r }) => ({ ...r, link: r.repartidor_id && tokenRep.has(r.repartidor_id) ? `${base}/delivery/${tokenRep.get(r.repartidor_id)}` : `${base}/ruta/${token}` }));
    const deliverys = repartidores.map(({ token, ...r }) => ({ ...r, link: `${base}/delivery/${token}` }));
    return ok({ ...lista, rutas: conLink, repartidores: deliverys }, { headers: { "Cache-Control": "no-store" } });
  },
  { permiso: "pedidos_mostrador" },
);
