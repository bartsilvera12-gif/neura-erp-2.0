/**
 * Los pedidos de WhatsApp de un chat (botón "Cerrar venta" de Omnicanal).
 *   GET /api/conversaciones/<id>/pedidos → { pedidos } de los últimos 30 días, sin anulados ni vencidos,
 *       del más nuevo al más viejo: { id, etiqueta, total, creado_at, pagado, encomienda, comprobante, ubicacion }
 *       (comprobante: mandó la foto; ubicacion: tiene el punto del mapa o no lo necesita: encomienda/retiro).
 * Para aprobar el pago: POST /api/pedidos-mostrador/whatsapp/<pedido> { accion: "aprobar_pago", avisar }.
 */
import { withTenant } from "@/lib/api/with-tenant";
import { ok, ERR } from "@/lib/api/responses";
import { UUID_RE, idDeRuta, idInvalido } from "@/modules/inventario/server/ids";
import { etiquetaPedido } from "@/modules/pedidos-mostrador/tipos";
import { coordenadasEnTexto } from "@/lib/bot-vendedor/geo";

export const dynamic = "force-dynamic";

type Fila = {
  id: string; numero: number; total: number | string; estado: string; creado_at: string; forma_pago: string | null; pago_estado: string | null;
  comprobante_lectura: { verificacion?: { ok?: boolean } } | null; encomienda?: unknown;
  comprobante_path: string | null; entrega: string | null; ubicacion: string | null; direccion: string | null;
};
const COLS = "id, numero, total, estado, creado_at, forma_pago, pago_estado, comprobante_lectura, comprobante_path, entrega, ubicacion, direccion";

export const GET = withTenant(async (ctx, req) => {
  const id = idDeRuta(req.url, "conversaciones");
  if (!id || !UUID_RE.test(id)) return idInvalido("conversación");
  const desde = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const consulta = (cols: string) =>
    ctx.db.select("pedidos_mostrador", cols).eq("conversacion_id", id).eq("origen", "whatsapp")
      .not("estado", "in", "(anulado,vencido)").gte("creado_at", desde).order("creado_at", { ascending: false }).limit(10);
  // Receta 201 (encomienda): sin ella, la columna no existe y se pide sin esa columna.
  let { data, error } = await consulta(`${COLS}, encomienda`);
  if (error) ({ data, error } = await consulta(COLS));
  if (error) {
    console.error("[conversaciones] pedidos del chat", error.message);
    return ERR.server();
  }
  const pedidos = ((data ?? []) as unknown as Fila[]).map((p) => ({
    id: p.id,
    etiqueta: etiquetaPedido(p.numero),
    total: Number(p.total) || 0,
    creado_at: p.creado_at,
    pagado: p.estado === "en_caja" || p.estado === "cobrado" || (p.pago_estado === "comprobante" && !!p.comprobante_lectura?.verificacion?.ok),
    encomienda: !!p.encomienda,
    comprobante: !!p.comprobante_path,
    ubicacion: p.entrega !== "envio" || !!p.encomienda || !!p.ubicacion || !!coordenadasEnTexto(p.direccion),
  }));
  return ok({ pedidos }, { headers: { "Cache-Control": "no-store" } });
});
