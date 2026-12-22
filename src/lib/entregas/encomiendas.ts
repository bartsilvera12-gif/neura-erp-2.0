/**
 * Reporte diario de encomiendas (pedidos de WhatsApp que van por transportadora, receta 201).
 * Una fila por pedido con lo que pide la transportadora: nombre y apellido, celular, cédula, ciudad,
 * transportadora, si retira en agencia o se entrega en la puerta, dirección, pedido y observación.
 * Solo servidor (cliente de sistema: quien llama valida el permiso).
 */
import { systemClient } from "@/lib/supabase/clients";
import { etiquetaPedido } from "@/modules/pedidos-mostrador/tipos";

export type FilaEncomienda = {
  pedido_id: string; pedido: string; creado_at: string; nombre: string; celular: string; cedula: string; ciudad: string;
  transportadora: string; entrega: string; direccion: string; pagado: boolean; observacion: string;
};

/** 595985451377 → "0985 451 377" */
function celular(t: string | null): string {
  const d = (t ?? "").replace(/\D/g, "");
  const local = d.startsWith("595") ? `0${d.slice(3)}` : d;
  return local.length === 10 ? `${local.slice(0, 4)} ${local.slice(4, 7)} ${local.slice(7)}` : local;
}

/** Cédula con puntos: 3505060 → "3.505.060" (si es número). */
function cedula(c: string | undefined): string {
  const d = (c ?? "").replace(/\D/g, "");
  return d.length >= 5 && d.length <= 9 ? Number(d).toLocaleString("es-PY") : (c ?? "");
}

/** Encomiendas cargadas ese día (fecha de Paraguay, YYYY-MM-DD). Sin la receta 201 devuelve []. */
export async function encomiendasDelDia(empresaId: string, fecha: string): Promise<FilaEncomienda[]> {
  const desde = new Date(`${fecha}T00:00:00-03:00`);
  const hasta = new Date(desde.getTime() + 86_400_000);
  const { data, error } = await systemClient()
    .from("pedidos_mostrador")
    .select("id, numero, creado_at, estado, cliente_nombre, contacto_telefono, direccion, nota, forma_pago, pago_estado, comprobante_lectura, encomienda")
    .eq("empresa_id", empresaId)
    .not("encomienda", "is", null)
    .neq("estado", "anulado")
    .gte("creado_at", desde.toISOString())
    .lt("creado_at", hasta.toISOString())
    .order("creado_at");
  if (error) {
    if (!/encomienda/.test(error.message)) console.error("[encomiendas]", error.message);
    return [];
  }
  type F = {
    id: string; numero: number; creado_at: string; estado: string; cliente_nombre: string | null; contacto_telefono: string | null;
    direccion: string | null; nota: string | null; forma_pago: string | null; pago_estado: string | null;
    comprobante_lectura: { verificacion?: { ok?: boolean } } | null; encomienda: Record<string, string> | null;
  };
  return ((data ?? []) as F[]).map((p) => {
    const e = p.encomienda ?? {};
    const pagado = p.forma_pago !== "transferencia" || (p.pago_estado === "comprobante" && !!p.comprobante_lectura?.verificacion?.ok);
    const retiro = e.retiro === "agencia" ? "Retira en agencia" : e.retiro === "puerta" ? "A domicilio" : "";
    return {
      pedido_id: p.id,
      pedido: etiquetaPedido(p.numero),
      creado_at: p.creado_at,
      nombre: e.nombre_completo || p.cliente_nombre || "",
      celular: celular(p.contacto_telefono),
      cedula: cedula(e.cedula),
      ciudad: e.ciudad || "",
      transportadora: e.transportadora || "",
      entrega: retiro,
      direccion: e.agencia || e.direccion || (e.retiro === "puerta" ? p.direccion ?? "" : ""),
      pagado,
      observacion: [pagado ? "Pagado." : p.pago_estado === "comprobante" ? "Comprobante en revisión." : "Falta el pago.", e.observacion ?? ""].filter(Boolean).join(" "),
    };
  });
}
