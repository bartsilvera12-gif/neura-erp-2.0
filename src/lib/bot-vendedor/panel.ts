/**
 * Inicio › Ventas del bot de WhatsApp: por día del mes en curso (hora de Paraguay), las ventas pagadas
 * (mismo criterio que el Resumen por día: comprobante verificado o aprobado, o ya en caja), las unidades,
 * el monto y los mensajes que mandó el bot (sin notas, avisos ni lo que escribe una persona).
 * Solo servidor (cliente de sistema: quien llama valida el permiso).
 */
import { systemClient } from "@/lib/supabase/clients";

export type DiaBot = { dia: string; ventas: number; unidades: number; monto: number; mensajes: number };
export type PanelBot = { hoy: string; dias: DiaBot[]; mes_anterior: { ventas: number; unidades: number; monto: number; mensajes: number } };

const PAGINA = 1000;
const diaPY = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/Asuncion" });

async function todas<T>(armar: (a: number, b: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; ; i += PAGINA) {
    const { data, error } = await armar(i, i + PAGINA - 1);
    if (error) throw new Error(error.message);
    const filas = (data ?? []) as T[];
    out.push(...filas);
    if (filas.length < PAGINA) return out;
  }
}

export async function panelBot(empresaId: string): Promise<PanelBot | null> {
  const db = systemClient();
  const { data: cfg } = await db.from("bot_vendedor_config").select("activo").eq("empresa_id", empresaId).eq("activo", true).limit(1);
  if (!cfg?.length) return null;

  const hoy = diaPY(new Date().toISOString());
  // Mes anterior "a la misma altura" (del 1 al mismo día), para comparar.
  const [y, m] = hoy.split("-").map(Number);
  const antIni = new Date(Date.UTC(m === 1 ? y - 1 : y, m === 1 ? 11 : m - 2, 1)).toISOString().slice(0, 10);
  const ultimoAnt = new Date(Date.UTC(y, m - 1, 0)).getUTCDate();
  const antFin = `${antIni.slice(0, 8)}${String(Math.min(Number(hoy.slice(8)), ultimoAnt)).padStart(2, "0")}`;
  const desde = new Date(`${antIni}T00:00:00-03:00`).toISOString();

  const [peds, msgs] = await Promise.all([
    // Los pagos del período pueden ser de pedidos cargados antes: 7 días más.
    todas<{ creado_at: string; comprobante_at: string | null; estado: string; total: number | string; comprobante_lectura: { verificacion?: { ok?: boolean } } | null; items: { cantidad: number | string }[] }>((a, b) =>
      db.from("pedidos_mostrador").select("creado_at, comprobante_at, estado, total, comprobante_lectura, items:pedido_mostrador_items(cantidad)")
        .eq("empresa_id", empresaId).eq("origen", "whatsapp").neq("estado", "anulado")
        .gte("creado_at", new Date(Date.parse(desde) - 7 * 86_400_000).toISOString()).order("creado_at").range(a, b)),
    todas<{ created_at: string }>((a, b) =>
      db.from("chat_mensajes").select("created_at").eq("empresa_id", empresaId).eq("from_me", true).is("autor_usuario_id", null)
        .or("desde_celular.is.null,desde_celular.eq.false").not("tipo", "in", "(nota,sistema,reaccion)")
        .gte("created_at", desde).order("created_at").range(a, b)),
  ]);

  const dias: DiaBot[] = [];
  for (let d = 1; d <= Number(hoy.slice(8)); d++) dias.push({ dia: `${hoy.slice(0, 8)}${String(d).padStart(2, "0")}`, ventas: 0, unidades: 0, monto: 0, mensajes: 0 });
  const porDia = new Map(dias.map((x) => [x.dia, x]));
  const ant = { ventas: 0, unidades: 0, monto: 0, mensajes: 0 };
  const destino = (dia: string) => porDia.get(dia) ?? (dia >= antIni && dia <= antFin ? ant : null);

  for (const p of peds) {
    const pagado = p.estado === "en_caja" || p.estado === "cobrado" || (p.estado === "whatsapp" && !!p.comprobante_lectura?.verificacion?.ok);
    if (!pagado) continue;
    const t = destino(diaPY(p.comprobante_at ?? p.creado_at));
    if (!t) continue;
    t.ventas++;
    t.unidades += (p.items ?? []).reduce((a, x) => a + (Number(x.cantidad) || 0), 0);
    t.monto += Number(p.total) || 0;
  }
  for (const x of msgs) {
    const t = destino(diaPY(x.created_at));
    if (t) t.mensajes++;
  }
  return { hoy, dias, mes_anterior: ant };
}
