/**
 * Resumen por día del WhatsApp de ventas — Caja › Pedidos de WhatsApp › Resumen por día.
 * Por cada día (hora de Paraguay):
 *   · chats: conversaciones en las que el cliente escribió ese día (las que "cayeron");
 *   · nuevos: de esos, los que escribieron por primera vez;
 *   · mensajes: mensajes del cliente (sin notas, avisos del sistema ni reacciones);
 *   · pedidos: pedidos de WhatsApp cargados ese día (sin anulados);
 *   · ventas y monto: pedidos pagados, por el día en que pagaron (comprobante verificado o aprobado,
 *     o ya pasados a caja);
 *   · conversión: ventas / chats del día.
 * Solo servidor (cliente de sistema: quien llama valida el permiso).
 */
import { systemClient } from "@/lib/supabase/clients";

export type DiaResumen = {
  fecha: string; chats: number; nuevos: number; mensajes: number; pedidos: number; ventas: number; monto: number; conversion: number | null;
};

const PAGINA = 1000;
const diaPY = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/Asuncion" });

/** Trae todas las filas de una consulta, de a 1000. */
async function todas<T>(armar: (desde: number, hasta: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; ; i += PAGINA) {
    const { data, error } = await armar(i, i + PAGINA - 1);
    if (error) throw new Error(error.message);
    const filas = (data ?? []) as T[];
    out.push(...filas);
    if (filas.length < PAGINA) return out;
  }
}

/** Los últimos `dias` días, del más nuevo al más viejo (hoy incluido, aunque esté en cero). */
export async function resumenPorDia(empresaId: string, dias = 30): Promise<DiaResumen[]> {
  const db = systemClient();
  const hoy = diaPY(new Date().toISOString());
  const fechas: string[] = [];
  for (let i = 0; i < dias; i++) fechas.push(new Date(Date.parse(`${hoy}T12:00:00-03:00`) - i * 86_400_000).toLocaleDateString("en-CA", { timeZone: "America/Asuncion" }));
  const desde = new Date(`${fechas[fechas.length - 1]}T00:00:00-03:00`).toISOString();

  const [msgs, convs, peds] = await Promise.all([
    todas<{ conversacion_id: string; created_at: string }>((a, b) =>
      db.from("chat_mensajes").select("conversacion_id, created_at").eq("empresa_id", empresaId).eq("from_me", false)
        .not("tipo", "in", "(nota,sistema,reaccion)").gte("created_at", desde).order("created_at").range(a, b)),
    todas<{ id: string; created_at: string }>((a, b) =>
      db.from("chat_conversaciones").select("id, created_at").eq("empresa_id", empresaId).gte("created_at", desde).order("created_at").range(a, b)),
    // Los pagos de estos días pueden ser de pedidos cargados antes: se traen 7 días más.
    todas<{ creado_at: string; comprobante_at: string | null; estado: string; total: number | string; comprobante_lectura: { verificacion?: { ok?: boolean } } | null }>((a, b) =>
      db.from("pedidos_mostrador").select("creado_at, comprobante_at, estado, total, comprobante_lectura").eq("empresa_id", empresaId).eq("origen", "whatsapp")
        .neq("estado", "anulado").gte("creado_at", new Date(Date.parse(desde) - 7 * 86_400_000).toISOString()).order("creado_at").range(a, b)),
  ]);

  const nuevasIds = new Map(convs.map((c) => [c.id, diaPY(c.created_at)]));
  const porDia = new Map(fechas.map((f) => [f, { chats: new Set<string>(), nuevos: new Set<string>(), mensajes: 0, pedidos: 0, ventas: 0, monto: 0 }]));
  for (const m of msgs) {
    const d = porDia.get(diaPY(m.created_at));
    if (!d) continue;
    d.mensajes++;
    d.chats.add(m.conversacion_id);
    if (nuevasIds.get(m.conversacion_id) === diaPY(m.created_at)) d.nuevos.add(m.conversacion_id);
  }
  for (const p of peds) {
    const cargado = porDia.get(diaPY(p.creado_at));
    if (cargado) cargado.pedidos++;
    const pagado = p.estado === "en_caja" || p.estado === "cobrado" || (p.estado === "whatsapp" && !!p.comprobante_lectura?.verificacion?.ok);
    if (!pagado) continue;
    const d = porDia.get(diaPY(p.comprobante_at ?? p.creado_at));
    if (!d) continue;
    d.ventas++;
    d.monto += Number(p.total) || 0;
  }
  return fechas.map((fecha) => {
    const d = porDia.get(fecha)!;
    const chats = d.chats.size;
    return { fecha, chats, nuevos: d.nuevos.size, mensajes: d.mensajes, pedidos: d.pedidos, ventas: d.ventas, monto: d.monto, conversion: chats ? d.ventas / chats : null };
  });
}
