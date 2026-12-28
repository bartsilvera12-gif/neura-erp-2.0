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
  /** Cuándo se marcó como despachada (encomienda.despachada_at); null = pendiente. */
  despachada_at: string | null;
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

const COLS = "id, numero, creado_at, estado, cliente_nombre, contacto_telefono, direccion, nota, forma_pago, pago_estado, comprobante_lectura, encomienda";

/** Encomiendas cargadas ese día (fecha de Paraguay, YYYY-MM-DD). Sin la receta 201 devuelve []. */
export async function encomiendasDelDia(empresaId: string, fecha: string): Promise<FilaEncomienda[]> {
  const desde = new Date(`${fecha}T00:00:00-03:00`);
  const hasta = new Date(desde.getTime() + 86_400_000);
  return (await leer(empresaId, (q) => q.gte("creado_at", desde.toISOString()).lt("creado_at", hasta.toISOString()))).filter(completa);
}

/** Encomiendas que todavía no se despacharon (de los últimos 60 días, de cualquier fecha). */
export async function encomiendasPendientes(empresaId: string): Promise<FilaEncomienda[]> {
  const desde = new Date(Date.now() - 60 * 86_400_000).toISOString();
  const filas = await leer(empresaId, (q) => q.gte("creado_at", desde));
  return filas.filter((f) => !f.despachada_at && completa(f));
}

/**
 * Lista para la transportadora: solo las pagadas y con los datos que pide (nombre, cédula y ciudad).
 * Las que no (ej. P-0059, 27/12: sin comprobante) siguen en el tablero hasta completarse.
 */
const completa = (f: FilaEncomienda) => f.pagado && !!f.nombre.trim() && !!f.cedula.trim() && !!f.ciudad.trim();

/** Marca (o desmarca) una encomienda como despachada. Devuelve un error legible o null. */
export async function marcarDespachada(empresaId: string, pedidoId: string, despachada: boolean, quien: string | null): Promise<string | null> {
  const db = systemClient();
  const { data } = await db.from("pedidos_mostrador").select("encomienda").eq("empresa_id", empresaId).eq("id", pedidoId).maybeSingle();
  const e = (data as { encomienda?: Record<string, unknown> | null } | null)?.encomienda;
  if (!e) return "Ese pedido no es una encomienda";
  const nueva = { ...e, despachada_at: despachada ? new Date().toISOString() : null, despachada_por: despachada ? quien : null };
  const { error } = await db.from("pedidos_mostrador").update({ encomienda: nueva }).eq("id", pedidoId);
  return error ? "No se pudo guardar" : null;
}

type Consulta = ReturnType<ReturnType<ReturnType<typeof systemClient>["from"]>["select"]>;
async function leer(empresaId: string, filtro: (q: Consulta) => Consulta): Promise<FilaEncomienda[]> {
  const base = systemClient().from("pedidos_mostrador").select(COLS).eq("empresa_id", empresaId).not("encomienda", "is", null).neq("estado", "anulado");
  const { data, error } = await filtro(base as unknown as Consulta).order("creado_at");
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
      despachada_at: (e as Record<string, string | null>).despachada_at ?? null,
    };
  });
}
