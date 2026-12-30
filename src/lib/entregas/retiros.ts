/**
 * Retiros del delivery (receta 206). Solo servidor.
 *
 * El delivery anota desde su página cuántos productos retira del local y cuántos devuelve; la tienda los
 * ve (y corrige o agrega) en Caja › Retiros del delivery. Lo entregado sale solo de sus entregas marcadas
 * como entregadas (unidades de cada pedido). Lo que le queda en mano al cerrar un día pasa al siguiente:
 *   en mano al cerrar = en mano al empezar + retiró − devolvió − encomiendas ± ajustes − entregó
 * (encomiendas: lo que llevó a la transportadora; tipo de la receta 208)
 * Las entregas se cuentan desde el día del primer movimiento anotado (antes no había control).
 */
import { systemClient } from "@/lib/supabase/clients";

const db = () => systemClient();

export type TipoRetiro = "retiro" | "devolucion" | "ajuste" | "encomienda";
export type MovimientoRetiro = {
  id: string; repartidor_id: string; repartidor: string; fecha: string; tipo: TipoRetiro; cantidad: number;
  nota: string | null; origen: "delivery" | "erp"; creado_por_nombre: string | null; creado_at: string;
};
export type DiaRetiros = {
  fecha: string; repartidor_id: string; repartidor: string;
  inicio: number; retiro: number; devolucion: number; encomienda: number; ajuste: number; entregado: number; fin: number;
};
export type EnMano = { hoy: string; inicio: number; retiro: number; devolucion: number; encomienda: number; entregado: number; en_mano: number; control: boolean };

export const diaPY = (iso?: string) => new Date(iso ?? Date.now()).toLocaleDateString("en-CA", { timeZone: "America/Asuncion" });
const sumarDia = (f: string, n: number) => new Date(Date.parse(`${f}T12:00:00-03:00`) + n * 86_400_000).toLocaleDateString("en-CA", { timeZone: "America/Asuncion" });

/** ¿Existe la tabla? (la receta 206 todavía no corrida: la función se esconde sin romper nada) */
function sinTabla(e: { message?: string; code?: string } | null): boolean {
  return !!e && (e.code === "42P01" || e.code === "PGRST205" || /entregas_retiros/.test(e.message ?? ""));
}

/** Unidades entregadas por día de cada delivery (de sus paradas entregadas). */
async function entregadoPorDia(empresaId: string, repartidorIds: string[]): Promise<Map<string, Map<string, number>>> {
  const out = new Map<string, Map<string, number>>();
  if (!repartidorIds.length) return out;
  const { data: rs } = await db().from("entregas_rutas").select("id, repartidor_id").eq("empresa_id", empresaId)
    .in("repartidor_id", repartidorIds).neq("estado", "anulada").limit(5000);
  const rutas = (rs ?? []) as { id: string; repartidor_id: string }[];
  const repDe = new Map(rutas.map((r) => [r.id, r.repartidor_id]));
  for (let i = 0; i < rutas.length; i += 200) {
    const { data } = await db().from("entregas_paradas")
      .select("ruta_id, entregado_at, pedido:pedidos_mostrador!pedido_id(items:pedido_mostrador_items(cantidad))")
      .in("ruta_id", rutas.slice(i, i + 200).map((r) => r.id)).eq("estado", "entregado").limit(10000);
    for (const f of (data ?? []) as unknown as { ruta_id: string; entregado_at: string | null; pedido: { items: { cantidad: number }[] } | null }[]) {
      if (!f.entregado_at) continue;
      const rep = repDe.get(f.ruta_id)!;
      const u = (f.pedido?.items ?? []).reduce((a, it) => a + Number(it.cantidad), 0);
      const m = out.get(rep) ?? new Map<string, number>();
      const d = diaPY(f.entregado_at);
      m.set(d, (m.get(d) ?? 0) + u);
      out.set(rep, m);
    }
  }
  return out;
}

/**
 * Día por día de cada delivery entre desde y hasta (más el saldo con que empieza cada día).
 * null si la receta 206 no está corrida.
 */
export async function resumenRetiros(empresaId: string, desde: string, hasta: string, repartidorId?: string | null): Promise<{ dias: DiaRetiros[]; movimientos: MovimientoRetiro[] } | null> {
  let q = db().from("entregas_retiros").select("id, repartidor_id, fecha, tipo, cantidad, nota, origen, creado_por_nombre, creado_at")
    .eq("empresa_id", empresaId).lte("fecha", hasta).order("fecha").order("creado_at").limit(20000);
  if (repartidorId) q = q.eq("repartidor_id", repartidorId);
  const { data, error } = await q;
  if (sinTabla(error)) return null;
  if (error) throw new Error(error.message);
  const movs = (data ?? []) as Omit<MovimientoRetiro, "repartidor">[];
  const repIds = [...new Set(movs.map((m) => m.repartidor_id))];
  const { data: reps } = await db().from("entregas_repartidores").select("id, nombre").eq("empresa_id", empresaId).in("id", repIds.length ? repIds : ["00000000-0000-0000-0000-000000000000"]);
  const nombre = new Map(((reps ?? []) as { id: string; nombre: string }[]).map((r) => [r.id, r.nombre]));
  const entregado = await entregadoPorDia(empresaId, repIds);
  const dias: DiaRetiros[] = [];
  for (const rep of repIds) {
    const propios = movs.filter((m) => m.repartidor_id === rep);
    const primero = propios[0]?.fecha;
    if (!primero) continue;
    let saldo = 0;
    for (let f = primero; f <= hasta; f = sumarDia(f, 1)) {
      const delDia = propios.filter((m) => m.fecha === f);
      const tot = (t: TipoRetiro) => delDia.filter((m) => m.tipo === t).reduce((a, m) => a + m.cantidad, 0);
      const d: DiaRetiros = {
        fecha: f, repartidor_id: rep, repartidor: nombre.get(rep) ?? "Delivery", inicio: saldo,
        retiro: tot("retiro"), devolucion: tot("devolucion"), encomienda: tot("encomienda"), ajuste: tot("ajuste"), entregado: entregado.get(rep)?.get(f) ?? 0, fin: 0,
      };
      d.fin = d.inicio + d.retiro - d.devolucion - d.encomienda + d.ajuste - d.entregado;
      saldo = d.fin;
      if (f >= desde && (d.retiro || d.devolucion || d.encomienda || d.ajuste || d.entregado || d.inicio)) dias.push(d);
    }
  }
  dias.sort((a, b) => (a.fecha === b.fecha ? a.repartidor.localeCompare(b.repartidor) : b.fecha.localeCompare(a.fecha)));
  const movimientos = movs.filter((m) => m.fecha >= desde).map((m) => ({ ...m, repartidor: nombre.get(m.repartidor_id) ?? "Delivery" })).reverse();
  return { dias, movimientos };
}

/** Lo que tiene en mano hoy un delivery (para su página). */
export async function enManoRepartidor(empresaId: string, repartidorId: string): Promise<EnMano | null> {
  const hoy = diaPY();
  const r = await resumenRetiros(empresaId, hoy, hoy, repartidorId);
  if (!r) return null;
  const d = r.dias.find((x) => x.fecha === hoy);
  if (!d) return { hoy, inicio: 0, retiro: 0, devolucion: 0, encomienda: 0, entregado: 0, en_mano: 0, control: false };
  return { hoy, inicio: d.inicio, retiro: d.retiro, devolucion: d.devolucion, encomienda: d.encomienda, entregado: d.entregado, en_mano: d.fin, control: true };
}

/** Anota un movimiento. Devuelve el error para mostrar, o null. */
export async function anotarRetiro(m: {
  empresaId: string; repartidorId: string; tipo: TipoRetiro; cantidad: number; nota?: string | null; fecha?: string | null;
  origen: "delivery" | "erp"; usuarioId?: string | null; usuarioNombre?: string | null;
}): Promise<string | null> {
  const cantidad = Math.trunc(m.cantidad);
  if (!cantidad || Math.abs(cantidad) > 10000 || (m.tipo !== "ajuste" && cantidad < 0)) return "Cantidad inválida";
  const fecha = m.fecha && /^\d{4}-\d{2}-\d{2}$/.test(m.fecha) ? m.fecha : diaPY();
  const { error } = await db().from("entregas_retiros").insert({
    empresa_id: m.empresaId, repartidor_id: m.repartidorId, fecha, tipo: m.tipo, cantidad, nota: m.nota?.trim().slice(0, 300) || null,
    origen: m.origen, creado_por: m.usuarioId ?? null, creado_por_nombre: m.usuarioNombre ?? null,
  });
  if (sinTabla(error)) return "Falta correr la receta 206 (retiros del delivery).";
  if (error) { console.error("[retiros] anotar", error.message); return "No se pudo guardar"; }
  return null;
}

export async function borrarRetiro(empresaId: string, id: string): Promise<string | null> {
  const { error } = await db().from("entregas_retiros").delete().eq("empresa_id", empresaId).eq("id", id);
  if (error) { console.error("[retiros] borrar", error.message); return "No se pudo borrar"; }
  return null;
}
