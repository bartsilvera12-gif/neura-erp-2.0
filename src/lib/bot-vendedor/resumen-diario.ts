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
import { entregasDePedidos } from "@/lib/entregas/rutas";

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

export type VentaDelDia = {
  pedido_id: string; etiqueta: string; cliente: string; telefono: string; total: number; pagado_at: string;
  entrega: string; aprobado_a_mano: boolean;
  /** Link firmado al comprobante (vale 1 h); null si no mandó foto. */
  comprobante_url: string | null; comprobante_es_pdf: boolean;
  /** Todas las fotos o PDF que mandó el cliente para pagar ese pedido (si mandó más de uno), la última primero. */
  comprobantes: { url: string; es_pdf: boolean; descargar: string }[];
  /** Ciudad de entrega y tipo ("Delivery", "Encomienda TSI", "Retira") por separado, para la tabla. */
  ciudad: string; tipo_entrega: string;
  /** Unidades del pedido (suma de los ítems). */
  cantidad: number;
  /** Cómo va la entrega: "Por preparar", "Sin ubicación", "En reparto", "Entregado", "No entregado", "Despachada", "En caja", "Cobrado". */
  estado_entrega: string;
  conversacion_id: string | null;
};

/** Las ventas pagadas un día (hora de Paraguay), con el comprobante de cada una para verlo. */
export async function ventasDelDia(
  empresaId: string, fecha: string, firmar: (paths: string[]) => Promise<Map<string, string>>, hastaFecha: string = fecha,
): Promise<VentaDelDia[]> {
  const db = systemClient();
  // Un día o un rango (desde `fecha` hasta `hastaFecha`, inclusive; hora de Paraguay).
  const desde = new Date(`${fecha}T00:00:00-03:00`);
  const hasta = new Date(new Date(`${hastaFecha}T00:00:00-03:00`).getTime() + 86_400_000);
  const cols = "id, numero, cliente_nombre, contacto_telefono, total, estado, entrega, nota, ubicacion, creado_at, comprobante_at, comprobante_path, comprobante_mime, comprobante_lectura, conversacion_id, items:pedido_mostrador_items(cantidad)";
  // Pagado ese día: por la fecha del comprobante (o de carga si no hay); se traen 7 días antes por si se cargó antes.
  const leer = (c: string) => db.from("pedidos_mostrador").select(c).eq("empresa_id", empresaId).eq("origen", "whatsapp").neq("estado", "anulado")
    .gte("creado_at", new Date(desde.getTime() - 7 * 86_400_000).toISOString()).lt("creado_at", hasta.toISOString()).order("comprobante_at");
  let { data, error } = await leer(`${cols}, encomienda`);
  if (error) ({ data, error } = await leer(cols));
  if (error) throw new Error(error.message);
  type F = {
    id: string; numero: number; cliente_nombre: string | null; contacto_telefono: string | null; total: number | string; estado: string; entrega: string | null;
    nota: string | null; creado_at: string; comprobante_at: string | null; comprobante_path: string | null; comprobante_mime: string | null;
    comprobante_lectura: { verificacion?: { ok?: boolean; manual?: boolean } } | null; encomienda?: { transportadora?: string; ciudad?: string } | null;
    conversacion_id: string | null; ubicacion: string | null; items: { cantidad: number | string }[] | null;
  };
  const dia = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/Asuncion" });
  const ventas = ((data ?? []) as unknown as F[]).filter((p) => {
    const pagado = p.estado === "en_caja" || p.estado === "cobrado" || !!p.comprobante_lectura?.verificacion?.ok;
    const d = dia(p.comprobante_at ?? p.creado_at);
    return pagado && d >= fecha && d <= hastaFecha;
  }).sort((a, b) => Date.parse(b.comprobante_at ?? b.creado_at) - Date.parse(a.comprobante_at ?? a.creado_at));
  // Lo que mandó el cliente para pagar: fotos o PDF del chat desde que se armó el pedido hasta 3 h después
  // del pago (si mandó varios comprobantes, se ven todos; el pedido solo guarda el último).
  const extras = new Map<string, { path: string; mime: string | null }[]>();
  for (const p of ventas) {
    if (!p.conversacion_id) continue;
    const hastaPago = new Date(Date.parse(p.comprobante_at ?? p.creado_at) + 3 * 3_600_000).toISOString();
    const { data: ms } = await db.from("chat_mensajes").select("media_path, media_mime, created_at").eq("conversacion_id", p.conversacion_id)
      .eq("from_me", false).in("tipo", ["imagen", "documento"]).not("media_path", "is", null)
      .gte("created_at", p.creado_at).lte("created_at", hastaPago).order("created_at", { ascending: false }).limit(8);
    extras.set(p.id, ((ms ?? []) as { media_path: string; media_mime: string | null }[]).map((m) => ({ path: m.media_path, mime: m.media_mime })));
  }
  const todos = [...ventas.map((p) => p.comprobante_path), ...[...extras.values()].flat().map((x) => x.path)].filter((x): x is string => !!x);
  const urls = await firmar(todos);
  // Cómo va la entrega: hoja de ruta del delivery (receta 196) y entregado a mano (receta 207, si existe).
  const rutas = await entregasDePedidos(empresaId, ventas.map((p) => p.id)).catch(() => new Map());
  const aMano = new Set<string>();
  if (ventas.length) {
    const { data: em, error: eEm } = await db.from("pedidos_mostrador").select("id").in("id", ventas.map((p) => p.id)).not("entregado_at", "is", null);
    if (!eEm) for (const x of (em ?? []) as { id: string }[]) aMano.add(x.id);
  }
  const estadoEntrega = (p: F): string => {
    if (aMano.has(p.id)) return "Entregado";
    const r = rutas.get(p.id);
    if (r?.estado === "entregado") return "Entregado";
    if (r && (r.estado === "asignado" || r.estado === "en_camino")) return "En reparto";
    if (p.encomienda) return (p.encomienda as { despachada_at?: string | null }).despachada_at ? "Despachada" : "Por despachar";
    if (p.estado === "cobrado") return "Cobrado";
    if (r?.estado === "no_entregado") return "No entregado";
    if (p.estado === "en_caja" && p.entrega !== "envio") return "En caja";
    if (p.entrega === "envio" && !p.ubicacion?.trim()) return "Sin ubicación";
    return "Por preparar";
  };
  return ventas.map((p) => {
    const tel = (p.contacto_telefono ?? "").replace(/^595/, "0");
    const ciudad = (p.nota ?? "").match(/Ciudad según mapa:\s*([^.(·]+)/i)?.[1]?.trim();
    const tipoEntrega = p.encomienda ? `Encomienda${p.encomienda.transportadora ? ` ${p.encomienda.transportadora}` : ""}` : p.entrega === "envio" ? "Delivery" : "Retira";
    const ciudadEntrega = (p.encomienda?.ciudad ?? ciudad ?? "").trim();
    const entrega = p.encomienda
      ? `Encomienda${p.encomienda.transportadora ? ` ${p.encomienda.transportadora}` : ""}${p.encomienda.ciudad ? ` · ${p.encomienda.ciudad}` : ""}`
      : p.entrega === "envio" ? `Delivery${ciudad ? ` · ${ciudad}` : ""}` : "Retira";
    return {
      pedido_id: p.id, etiqueta: `P-${String(p.numero).padStart(4, "0")}`, cliente: p.cliente_nombre?.trim() || "Sin nombre",
      telefono: tel.length === 10 ? `${tel.slice(0, 4)} ${tel.slice(4, 7)} ${tel.slice(7)}` : tel,
      total: Number(p.total) || 0, pagado_at: p.comprobante_at ?? p.creado_at, entrega,
      aprobado_a_mano: !!p.comprobante_lectura?.verificacion?.manual,
      comprobante_url: p.comprobante_path ? urls.get(p.comprobante_path) ?? null : null,
      comprobante_es_pdf: (p.comprobante_mime ?? "").includes("pdf"),
      comprobantes: (() => {
        const lista = [
          ...(p.comprobante_path ? [{ path: p.comprobante_path, mime: p.comprobante_mime }] : []),
          ...(extras.get(p.id) ?? []),
        ];
        const vistos = new Set<string>();
        const etq = `P-${String(p.numero).padStart(4, "0")}`;
        const filtrados = lista.filter((x) => !vistos.has(x.path) && vistos.add(x.path) && urls.has(x.path));
        return filtrados.map((x, i) => {
          const es_pdf = (x.mime ?? "").includes("pdf");
          const nombre = `Comprobante_${etq}${filtrados.length > 1 ? `_${i + 1}` : ""}.${es_pdf ? "pdf" : (x.mime ?? "").includes("png") ? "png" : "jpg"}`;
          const url = urls.get(x.path)!;
          // El link firmado de Storage baja el archivo (en vez de abrirlo) con ?download=nombre.
          return { url, es_pdf, descargar: `${url}${url.includes("?") ? "&" : "?"}download=${encodeURIComponent(nombre)}` };
        });
      })(),
      ciudad: ciudadEntrega, tipo_entrega: tipoEntrega,
      cantidad: (p.items ?? []).reduce((a, x) => a + (Number(x.cantidad) || 0), 0),
      estado_entrega: estadoEntrega(p),
      conversacion_id: p.conversacion_id,
    };
  });
}
