/**
 * Reporte diario de encomiendas (receta 201) — Caja › Pedidos de WhatsApp › Encomiendas.
 *   GET ?fecha=YYYY-MM-DD           → { fecha, filas }
 *   GET ?fecha=YYYY-MM-DD&excel=1   → .xlsx (Envíos por transportadora)
 */
import { withTenant } from "@/lib/api/with-tenant";
import { ok, fail } from "@/lib/api/responses";
import { buildXlsx, hoja, xlsxHeaders } from "@/lib/excel/xlsx";
import { encomiendasDelDia } from "@/lib/entregas/encomiendas";

export const dynamic = "force-dynamic";
const hoyPY = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Asuncion" });

export const GET = withTenant(
  async (ctx, req) => {
    const q = new URL(req.url).searchParams;
    const fecha = q.get("fecha") || hoyPY();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return fail("Fecha inválida", 400);
    const filas = await encomiendasDelDia(ctx.empresaId, fecha);
    if (!q.get("excel")) return ok({ fecha, filas }, { headers: { "Cache-Control": "no-store" } });
    const [a, m, d] = fecha.split("-");
    const xlsx = buildXlsx([
      hoja("Envíos transportadora", filas, [
        { header: "Nombre y apellido", value: (f) => f.nombre, width: 26 },
        { header: "Celular", value: (f) => f.celular, width: 15 },
        { header: "Cédula", value: (f) => f.cedula, width: 12 },
        { header: "Ciudad de destino", value: (f) => f.ciudad, width: 24 },
        { header: "Transportadora", value: (f) => f.transportadora, width: 16 },
        { header: "Entrega", value: (f) => f.entrega, width: 18 },
        { header: "Dirección (agencia o casa)", value: (f) => f.direccion, width: 48 },
        { header: "Pedido", value: (f) => f.pedido, width: 9 },
        { header: "Observación", value: (f) => f.observacion, width: 48 },
      ]),
    ]);
    return new Response(xlsx as unknown as BodyInit, { status: 200, headers: xlsxHeaders(`Envios_transportadora_${d}-${m}-${a}`) });
  },
  { permiso: "pedidos_mostrador" },
);
