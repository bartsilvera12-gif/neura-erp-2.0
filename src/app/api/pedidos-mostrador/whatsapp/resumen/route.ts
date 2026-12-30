/**
 * Resumen por día del WhatsApp de ventas — Caja › Pedidos de WhatsApp › Resumen por día.
 *   GET ?dias=30          → { dias: DiaResumen[] } (del más nuevo al más viejo)
 *   GET ?dias=30&excel=1  → .xlsx
 *   GET ?ventas=YYYY-MM-DD[&hasta=YYYY-MM-DD][&excel=1] → { ventas } (o el .xlsx de esa lista): cada venta pagada ese día (o en el rango, hasta
 *        92 días), con sus comprobantes (links firmados), de la más nueva a la más vieja
 */
import { withTenant } from "@/lib/api/with-tenant";
import { ok, fail } from "@/lib/api/responses";
import { buildXlsx, hoja, xlsxHeaders } from "@/lib/excel/xlsx";
import { resumenPorDia, ventasDelDia } from "@/lib/bot-vendedor/resumen-diario";
import { firmarAdjuntosChat } from "@/lib/conversaciones/servidor";

export const dynamic = "force-dynamic";

export const GET = withTenant(
  async (ctx, req) => {
    const q = new URL(req.url).searchParams;
    const fecha = q.get("ventas");
    if (fecha) {
      const hasta = q.get("hasta") || fecha;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || !/^\d{4}-\d{2}-\d{2}$/.test(hasta) || hasta < fecha) return fail("Fecha inválida", 400);
      if (Date.parse(hasta) - Date.parse(fecha) > 92 * 86_400_000) return fail("Elegí un rango de hasta 3 meses", 400);
      try {
        const ventas = await ventasDelDia(ctx.empresaId, fecha, (paths) => firmarAdjuntosChat(ctx.empresaId, paths), hasta);
        if (q.get("excel")) {
          const fmt = (iso: string) => new Date(iso).toLocaleString("es-PY", { timeZone: "America/Asuncion", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
          const xlsx = buildXlsx([
            hoja("Ventas", ventas, [
              { header: "Pedido", value: (v) => v.etiqueta, width: 9 },
              { header: "Fecha de pago", value: (v) => fmt(v.pagado_at), width: 17 },
              { header: "Cliente", value: (v) => v.cliente, width: 26 },
              { header: "Teléfono", value: (v) => v.telefono, width: 14 },
              { header: "Ciudad", value: (v) => v.ciudad, width: 20 },
              { header: "Tipo de entrega", value: (v) => v.tipo_entrega, width: 22 },
              { header: "Cantidad", value: (v) => v.cantidad, width: 9 },
              { header: "Monto (Gs)", value: (v) => v.total, width: 13 },
              { header: "Entrega", value: (v) => v.estado_entrega, width: 18 },
              { header: "Validación", value: (v) => (v.aprobado_a_mano ? "A mano" : "Bot"), width: 11 },
            ]),
          ]);
          return new Response(xlsx as unknown as BodyInit, { status: 200, headers: xlsxHeaders(`Ventas_whatsapp_${fecha}${hasta !== fecha ? `_al_${hasta}` : ""}`) });
        }
        return ok({ ventas }, { headers: { "Cache-Control": "no-store" } });
      } catch (e) {
        console.error("[resumen whatsapp] ventas", (e as Error).message);
        return fail("No se pudieron leer las ventas", 400);
      }
    }
    const n = Math.min(90, Math.max(1, Math.trunc(Number(q.get("dias")) || 30)));
    let dias;
    try {
      dias = await resumenPorDia(ctx.empresaId, n);
    } catch (e) {
      console.error("[resumen whatsapp]", (e as Error).message);
      return fail("No se pudo armar el resumen", 400);
    }
    if (!q.get("excel")) return ok({ dias }, { headers: { "Cache-Control": "no-store" } });
    const xlsx = buildXlsx([
      hoja("Resumen por día", dias, [
        { header: "Fecha", value: (d) => d.fecha.split("-").reverse().join("/"), width: 12 },
        { header: "Chats", value: (d) => d.chats, width: 8 },
        { header: "Nuevos", value: (d) => d.nuevos, width: 8 },
        { header: "Mensajes", value: (d) => d.mensajes, width: 10 },
        { header: "Pedidos", value: (d) => d.pedidos, width: 9 },
        { header: "Ventas (pagadas)", value: (d) => d.ventas, width: 15 },
        { header: "Monto vendido (Gs)", value: (d) => d.monto, width: 18 },
        { header: "Conversión %", value: (d) => (d.conversion == null ? "" : Math.round(d.conversion * 1000) / 10), width: 13 },
      ]),
    ]);
    return new Response(xlsx as unknown as BodyInit, { status: 200, headers: xlsxHeaders(`Resumen_whatsapp_${n}_dias`) });
  },
  { permiso: "pedidos_mostrador" },
);
