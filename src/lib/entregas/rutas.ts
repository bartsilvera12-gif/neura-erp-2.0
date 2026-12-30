/**
 * Hojas de ruta del delivery para los pedidos de WhatsApp (receta 196).
 *
 * La tienda manda lo preparado con envío a una ruta; el delivery abre /ruta/<token> (sin usuario) y
 * marca cada parada En camino → Entregado / No entregado. Al salir hacia un cliente, el cliente
 * recibe por WhatsApp el link /seguimiento/<token> de su pedido.
 *
 * Todo con el cliente de sistema: las tablas no tienen permisos para la sesión. Quien llama valida
 * antes el permiso (rutas de la app) o el token (rutas públicas).
 */
import { randomBytes } from "node:crypto";
import { systemClient } from "@/lib/supabase/clients";
import { avisarAlCliente } from "@/lib/bot-vendedor/bot";
import { etiquetaPedido } from "@/modules/pedidos-mostrador/tipos";
import { anotarRetiro, enManoRepartidor, type EnMano } from "@/lib/entregas/retiros";

const db = () => systemClient();
export const TOKEN_ENTREGA_RE = /^[0-9a-f]{48}$/;
const token = () => randomBytes(24).toString("hex");

export type EstadoParada = "asignado" | "en_camino" | "entregado" | "no_entregado";

/** La entrega de un pedido, para el tablero. */
export type EntregaDePedido = {
  parada_id: string; ruta_id: string; ruta_numero: number; repartidor: string; estado: EstadoParada;
  motivo: string | null; en_camino_at: string | null; entregado_at: string | null;
};

type FilaParada = {
  id: string; ruta_id: string; pedido_id: string; secuencia: number; estado: EstadoParada; seguimiento_token: string;
  motivo: string | null; en_camino_at: string | null; entregado_at: string | null; creado_at: string;
  ruta: { numero: number; repartidor: string; estado: string } | null;
};
type FilaPedido = {
  id: string; empresa_id: string; numero: number; estado: string; total: number; nota: string | null; cliente_nombre: string | null;
  contacto_telefono: string | null; entrega: string | null; direccion: string | null; ubicacion: string | null;
  forma_pago: string | null; pago_estado: string | null; sena_pct?: number | null; conversacion_id: string | null;
  comprobante_lectura: { verificacion?: { ok?: boolean } } | null; creado_at: string;
};
const COLS_PEDIDO =
  "id, empresa_id, numero, estado, total, nota, cliente_nombre, contacto_telefono, entrega, direccion, ubicacion, forma_pago, pago_estado, sena_pct, conversacion_id, comprobante_lectura, creado_at";

/** Lo que falta pagar del pedido al recibirlo: todo si paga al recibir; si transfirió una parte, el saldo. */
async function senaTienda(empresaId: string): Promise<number> {
  const { data } = await db().from("bot_vendedor_config").select("sena_pct").eq("empresa_id", empresaId).maybeSingle();
  return Math.min(100, Math.max(1, Math.round(Number((data as { sena_pct?: number } | null)?.sena_pct) || 100)));
}
function saldoPedido(p: { total: number; forma_pago: string | null; sena_pct?: number | null }, senaDefault: number): number {
  const total = Number(p.total);
  if (p.forma_pago !== "transferencia") return total;
  const pct = Math.min(100, Math.max(1, Math.round(Number(p.sena_pct ?? senaDefault) || 100)));
  return pct >= 100 ? 0 : total - Math.ceil((total * pct) / 100);
}

/** "-25.28,-57.63" → [lat, lng] */
export function coordenadas(u: string | null | undefined): [number, number] | null {
  const m = (u ?? "").match(/(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)/);
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? [lat, lng] : null;
}

/** Lo que el delivery cobra del envío, según la nota del bot ("Envío Urbanbox Gs 25.000", "Envío gratis"). null = no dice. */
export function envioDeNota(nota: string | null | undefined): { gratis: boolean; monto: number | null } | null {
  const t = nota ?? "";
  if (/env[ií]o\s+gratis/i.test(t)) return { gratis: true, monto: 0 };
  const m = t.match(/env[ií]o[^0-9\n]{0,40}?(?:gs\.?|₲)\s*([\d.]+)/i);
  if (!m) return null;
  const monto = Number(m[1].replace(/\./g, ""));
  return Number.isFinite(monto) && monto > 0 ? { gratis: false, monto } : null;
}

/** La dirección que anotó el bot, sin coordenadas ni links (eso va en los botones de mapa). */
export function direccionLegible(d: string | null | undefined): string | null {
  const t = (d ?? "")
    .replace(/Ubicaci[oó]n(?: WhatsApp)?:\s*-?\d+\.\d+\s*,\s*-?\d+\.\d+/gi, "")
    .replace(/-?\d{1,2}\.\d{4,}\s*,\s*-?\d{1,3}\.\d{4,}/g, "")
    .replace(/\(?https?:\/\/\S+?\)?(?=\s|$)/g, "")
    .replace(/\(\s*\)/g, "")
    .replace(/\s*·\s*Ubicaci[oó]n en el mapa:\s*/i, " · Mapa: ")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s.·,]+|[\s·,]+$/g, "")
    .trim();
  return t || null;
}

/** Distancia aproximada en km (alcanza para ordenar paradas de una ciudad). */
function km(a: [number, number], b: [number, number]): number {
  const r = Math.PI / 180;
  const x = (b[1] - a[1]) * r * Math.cos(((a[0] + b[0]) / 2) * r);
  const y = (b[0] - a[0]) * r;
  return Math.sqrt(x * x + y * y) * 6371;
}

/**
 * Orden de las paradas por cercanía (vecino más cercano + 2-opt, camino abierto).
 *   · Con `inicio` (punto de partida: el local, el depósito…): arranca por la parada más cercana a ese
 *     punto y sigue por la más cercana a la anterior; el punto de partida queda fijo al principio.
 *   · Sin inicio: arranca por la parada más alejada del centro del grupo (de una punta a la otra).
 * Las que no tienen ubicación van al final, en el orden que llegaron.
 */
export function ordenarPorCercania<T extends { ubicacion: string | null }>(paradas: T[], inicio?: [number, number] | null): T[] {
  const con = paradas.map((p) => ({ p, c: coordenadas(p.ubicacion) })).filter((x): x is { p: T; c: [number, number] } => !!x.c);
  const sin = paradas.filter((p) => !coordenadas(p.ubicacion));
  if (!con.length) return sin;
  type Nodo = { p: T | null; c: [number, number] };
  const resto: Nodo[] = [...con];
  let actual: Nodo;
  const orden: Nodo[] = [];
  if (inicio) {
    actual = { p: null, c: inicio };
    orden.push(actual);
  } else {
    if (con.length < 3) return [...con.map((x) => x.p), ...sin];
    const centro: [number, number] = [con.reduce((a, x) => a + x.c[0], 0) / con.length, con.reduce((a, x) => a + x.c[1], 0) / con.length];
    actual = resto.reduce((m, x) => (km(x.c, centro) > km(m.c, centro) ? x : m));
    resto.splice(resto.indexOf(actual), 1);
    orden.push(actual);
  }
  while (resto.length) {
    let i = 0;
    for (let j = 1; j < resto.length; j++) if (km(actual.c, resto[j].c) < km(actual.c, resto[i].c)) i = j;
    actual = resto.splice(i, 1)[0];
    orden.push(actual);
  }
  // 2-opt: da vuelta tramos mientras acorte el recorrido (el primer nodo no se mueve).
  let mejoro = true;
  for (let vuelta = 0; mejoro && vuelta < 50; vuelta++) {
    mejoro = false;
    for (let i = 0; i < orden.length - 2; i++) {
      for (let k = i + 1; k < orden.length - 1; k++) {
        const antes = km(orden[i].c, orden[i + 1].c) + km(orden[k].c, orden[k + 1].c);
        const despues = km(orden[i].c, orden[k].c) + km(orden[i + 1].c, orden[k + 1].c);
        if (despues + 1e-9 < antes) {
          orden.splice(i + 1, k - i, ...orden.slice(i + 1, k + 1).reverse());
          mejoro = true;
        }
      }
    }
  }
  return [...orden.filter((x) => x.p).map((x) => x.p as T), ...sin];
}

// ── Puntos de partida (receta 203) ───────────────────────────────────────────
export type Partida = { id: string; nombre: string; lat: number; lng: number; predeterminada: boolean };

/** Los puntos de partida guardados (la predeterminada primero). Sin la receta 203: []. */
export async function listarPartidas(empresaId: string): Promise<Partida[]> {
  const { data, error } = await db().from("entregas_partidas").select("id, nombre, lat, lng, predeterminada").eq("empresa_id", empresaId)
    .order("predeterminada", { ascending: false }).order("nombre");
  return error ? [] : ((data ?? []) as Partida[]);
}

export async function guardarPartida(empresaId: string, p: { nombre: string; lat: number; lng: number; predeterminada: boolean }): Promise<Partida | string> {
  if (p.predeterminada) await db().from("entregas_partidas").update({ predeterminada: false }).eq("empresa_id", empresaId);
  const { data, error } = await db().from("entregas_partidas")
    .insert({ empresa_id: empresaId, nombre: p.nombre.trim().slice(0, 60), lat: p.lat, lng: p.lng, predeterminada: p.predeterminada })
    .select("id, nombre, lat, lng, predeterminada").single();
  if (error) {
    if (/entregas_partidas/.test(error.message) && /exist|schema cache/i.test(error.message)) return "Falta aplicar la receta 203 (puntos de partida)";
    if (/duplicate|unique/i.test(error.message)) return "Ya hay un punto con ese nombre";
    return "No se pudo guardar el punto";
  }
  return data as Partida;
}

export async function borrarPartida(empresaId: string, id: string): Promise<void> {
  await db().from("entregas_partidas").delete().eq("empresa_id", empresaId).eq("id", id);
}

/** ¿El pedido puede salir a reparto? (con envío, pago listo y no anulado). */
function motivoNoSale(p: FilaPedido): string | null {
  const e = etiquetaPedido(p.numero);
  if (p.entrega !== "envio") return `${e} es para retirar en el local`;
  if (p.estado === "anulado" || p.estado === "vencido") return `${e} está ${p.estado}`;
  if (p.forma_pago === "transferencia" && !(p.pago_estado === "comprobante" && p.comprobante_lectura?.verificacion?.ok))
    return `${e} todavía no tiene el pago aprobado`;
  return null;
}

/** Las entregas de esos pedidos (la viva, o si no la última no entregada). */
export async function entregasDePedidos(empresaId: string, pedidoIds: string[]): Promise<Map<string, EntregaDePedido>> {
  const r = new Map<string, EntregaDePedido>();
  if (!pedidoIds.length) return r;
  const { data, error } = await db()
    .from("entregas_paradas")
    .select("id, ruta_id, pedido_id, estado, motivo, en_camino_at, entregado_at, creado_at, ruta:entregas_rutas!ruta_id(numero, repartidor, estado)")
    .eq("empresa_id", empresaId)
    .in("pedido_id", pedidoIds)
    .order("creado_at", { ascending: true });
  if (error) {
    // Sin la receta 196 el tablero sigue andando como antes.
    if (!/entregas_paradas/.test(error.message)) console.error("[entregas] paradas de pedidos", error.message);
    return r;
  }
  for (const f of (data ?? []) as unknown as FilaParada[]) {
    const previa = r.get(f.pedido_id);
    if (previa && previa.estado !== "no_entregado" && f.estado === "no_entregado") continue;
    r.set(f.pedido_id, {
      parada_id: f.id, ruta_id: f.ruta_id, ruta_numero: f.ruta?.numero ?? 0, repartidor: f.ruta?.repartidor ?? "",
      estado: f.estado, motivo: f.motivo, en_camino_at: f.en_camino_at, entregado_at: f.entregado_at,
    });
  }
  return r;
}

export type RutaResumen = {
  id: string; numero: number; repartidor: string; repartidor_id: string | null; repartidor_telefono: string | null; estado: string; token: string; creado_at: string;
  creado_por_nombre: string | null; paradas: { pedido_id: string; etiqueta: string; cliente: string; estado: EstadoParada; comentario?: string | null; motivo?: string | null; ciudad?: string | null }[];
  /** Receta 204: comentario de la tienda para toda la ruta. */
  comentario?: string | null;
};

/** Rutas activas y las de los últimos 2 días. */
/** La ciudad de una entrega: la que anotó el bot ("Ciudad según mapa: Limpio") o la que figura en la dirección. */
function ciudadDe(nota: string | null, direccion: string | null): string | null {
  const n = (nota ?? "").match(/Ciudad según mapa:\s*([^.(·]+)/i)?.[1]?.trim();
  if (n) return n;
  // "Fernando de la Mora. Envío Gs 25.000…": la nota empieza con la ciudad.
  const inicio = (nota ?? "").split(/[.·]/)[0]?.trim() ?? "";
  if (inicio && inicio.length <= 30 && !/\d|env[ií]o|encomienda|falta|pendiente/i.test(inicio)) return inicio;
  const m = (direccion ?? "").match(/Mapa:\s*([^·]+)|Ubicación en el mapa:\s*([^·]+)|\(([^)]+)\)/i);
  return (m?.[1] ?? m?.[2] ?? m?.[3] ?? "").trim().replace(/\s*\((Central|Capital)\)$/i, "") || null;
}

export async function listarRutas(empresaId: string): Promise<RutaResumen[]> {
  const desde = new Date(Date.now() - 2 * 86_400_000).toISOString();
  const leer = (conComentario: boolean) =>
    db()
      .from("entregas_rutas")
      .select(`id, numero, repartidor, repartidor_id, repartidor_telefono, estado, token, creado_at, creado_por_nombre${conComentario ? ", comentario" : ""}, paradas:entregas_paradas(pedido_id, secuencia, estado, motivo${conComentario ? ", comentario" : ""}, pedido:pedidos_mostrador!pedido_id(numero, cliente_nombre, nota, direccion))`)
      .eq("empresa_id", empresaId)
      .or(`estado.eq.activa,creado_at.gte.${desde}`)
      .neq("estado", "anulada")
      .order("creado_at", { ascending: false })
      .limit(30);
  // Receta 204 (comentarios): sin ella, la columna no existe y se pide sin comentarios.
  let { data, error } = await leer(true);
  if (error && /comentario/.test(error.message)) ({ data, error } = await leer(false));
  if (error) {
    if (!/entregas_rutas/.test(error.message)) console.error("[entregas] listar rutas", error.message);
    return [];
  }
  type F = Omit<RutaResumen, "paradas"> & { paradas: { pedido_id: string; secuencia: number; estado: EstadoParada; comentario?: string | null; motivo?: string | null; pedido: { numero: number; cliente_nombre: string | null; nota: string | null; direccion: string | null } | null }[] };
  return ((data ?? []) as unknown as F[]).map((r) => ({
    ...r,
    paradas: [...r.paradas].sort((a, b) => a.secuencia - b.secuencia).map((p) => ({
      pedido_id: p.pedido_id, etiqueta: etiquetaPedido(p.pedido?.numero ?? 0), cliente: p.pedido?.cliente_nombre ?? "Sin nombre", estado: p.estado, comentario: p.comentario ?? null, motivo: p.motivo ?? null, ciudad: ciudadDe(p.pedido?.nota ?? null, p.pedido?.direccion ?? null),
    })),
  }));
}

/** Nombres y teléfonos de los deliverys que ya se usaron (para elegir rápido). */
// ── Deliverys (receta 198): cada uno con su página fija /delivery/<token> ─────
export type Repartidor = { id: string; nombre: string; telefono: string | null; activo: boolean; token: string };

export async function listarRepartidores(empresaId: string): Promise<Repartidor[]> {
  const { data, error } = await db().from("entregas_repartidores").select("id, nombre, telefono, activo, token").eq("empresa_id", empresaId).order("nombre");
  if (error) {
    if (!/entregas_repartidores/.test(error.message)) console.error("[entregas] repartidores", error.message);
    return [];
  }
  return (data ?? []) as Repartidor[];
}

const telLimpio = (t: string | null | undefined) => t?.replace(/[^\d+]/g, "") || null;

/** Alta o cambio de un delivery. `regenerar` = link nuevo (el viejo deja de andar). */
export async function guardarRepartidor(
  empresaId: string,
  input: { id?: string | null; nombre?: string; telefono?: string | null; activo?: boolean; regenerar?: boolean },
): Promise<{ ok: true; repartidor: Repartidor } | { ok: false; mensaje: string }> {
  const cambios: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (input.nombre !== undefined) cambios.nombre = input.nombre.trim();
  if (input.telefono !== undefined) cambios.telefono = telLimpio(input.telefono);
  if (input.activo !== undefined) cambios.activo = input.activo;
  if (input.regenerar) cambios.token = token();
  const q = input.id
    ? db().from("entregas_repartidores").update(cambios).eq("empresa_id", empresaId).eq("id", input.id)
    : db().from("entregas_repartidores").insert({ ...cambios, empresa_id: empresaId, token: token() });
  const { data, error } = await q.select("id, nombre, telefono, activo, token").maybeSingle();
  if (error) return { ok: false, mensaje: /duplicate|unique/i.test(error.message) ? "Ya hay un delivery con ese nombre" : "No se pudo guardar el delivery" };
  if (!data) return { ok: false, mensaje: "Delivery no encontrado" };
  return { ok: true, repartidor: data as Repartidor };
}

/** El delivery de la ruta: el elegido, o uno por nombre (si no existe, se crea con su página). */
async function resolverRepartidor(empresaId: string, input: { repartidor_id?: string | null; repartidor?: string; telefono?: string | null }): Promise<Repartidor | string> {
  if (input.repartidor_id) {
    const { data } = await db().from("entregas_repartidores").select("id, nombre, telefono, activo, token").eq("empresa_id", empresaId).eq("id", input.repartidor_id).maybeSingle();
    return (data as Repartidor | null) ?? "Ese delivery ya no existe";
  }
  const nombre = input.repartidor?.trim();
  if (!nombre) return "Elegí el delivery";
  const lista = await listarRepartidores(empresaId);
  const ya = lista.find((r) => r.nombre.trim().toLowerCase() === nombre.toLowerCase());
  if (ya) {
    if (input.telefono && telLimpio(input.telefono) !== ya.telefono) await guardarRepartidor(empresaId, { id: ya.id, telefono: input.telefono });
    return ya;
  }
  const r = await guardarRepartidor(empresaId, { nombre, telefono: input.telefono ?? null });
  return r.ok ? r.repartidor : r.mensaje;
}

/**
 * Los pedidos que van a salir en una ruta, validados (con envío, pago listo, no encomienda, no en otra
 * ruta viva); los que estaban "por preparar" pasan a caja con `aCaja`. Devuelve un error legible o los pedidos.
 */
async function pedidosParaRuta(empresaId: string, ids: string[], aCaja: (pedidoId: string) => Promise<string | null>): Promise<FilaPedido[] | string> {
  const { data, error } = await db().from("pedidos_mostrador").select(COLS_PEDIDO).eq("empresa_id", empresaId).eq("origen", "whatsapp").in("id", ids);
  if (error) return "No se pudieron leer los pedidos";
  const pedidos = ids.map((id) => ((data ?? []) as FilaPedido[]).find((p) => p.id === id)).filter((p): p is FilaPedido => !!p);
  if (pedidos.length !== ids.length) return "Algún pedido ya no existe";
  for (const p of pedidos) {
    const no = motivoNoSale(p);
    if (no) return no;
  }
  // Receta 201: una encomienda va por transportadora, no con el delivery (sin la receta, la consulta falla y sigue).
  const { data: enc } = await db().from("pedidos_mostrador").select("numero").eq("empresa_id", empresaId).in("id", ids).not("encomienda", "is", null);
  const encomienda = (enc ?? []) as { numero: number }[];
  if (encomienda.length) return `${etiquetaPedido(encomienda[0].numero)} es encomienda por transportadora: no va con el delivery`;
  const vivas = await entregasDePedidos(empresaId, ids);
  for (const p of pedidos) {
    const e = vivas.get(p.id);
    if (e && e.estado !== "no_entregado") return `${etiquetaPedido(p.numero)} ya está en la ruta ${e.ruta_numero} (${e.repartidor})`;
  }
  // Lo que estaba por preparar pasa a caja (para cobrarlo/facturarlo como siempre).
  for (const p of pedidos) {
    if (p.estado !== "whatsapp") continue;
    const fallo = await aCaja(p.id);
    if (fallo) return fallo;
  }
  return pedidos;
}

/**
 * Arma una hoja de ruta con esos pedidos. `ordenar` = por cercanía; si no, en el orden recibido.
 * Los pedidos que todavía estaban "por preparar" la ruta los da por preparados (los manda a caja
 * con `aCaja`, que corre con la sesión de quien la arma).
 */
export async function crearRuta(
  empresaId: string,
  quien: { id: string; nombre: string | null },
  input: {
    pedidos: string[]; repartidor_id?: string | null; repartidor?: string; telefono?: string | null; ordenar: boolean;
    /** Desde dónde sale el delivery (receta 203): las paradas se ordenan desde ahí. */
    partida?: { nombre: string; lat: number; lng: number } | null;
  },
  aCaja: (pedidoId: string) => Promise<string | null>,
): Promise<{ ok: true; ruta: RutaResumen } | { ok: false; mensaje: string }> {
  const ids = [...new Set(input.pedidos)];
  if (!ids.length) return { ok: false, mensaje: "Elegí al menos un pedido" };
  const rep = await resolverRepartidor(empresaId, input);
  if (typeof rep === "string") return { ok: false, mensaje: rep };
  const listos = await pedidosParaRuta(empresaId, ids, aCaja);
  if (typeof listos === "string") return { ok: false, mensaje: listos };
  const pedidos = listos;
  const inicio: [number, number] | null = input.partida ? [input.partida.lat, input.partida.lng] : null;
  const orden = input.ordenar ? ordenarPorCercania(pedidos, inicio) : pedidos;

  const { data: ult } = await db().from("entregas_rutas").select("numero").eq("empresa_id", empresaId).order("numero", { ascending: false }).limit(1);
  let numero = (((ult ?? []) as { numero: number }[])[0]?.numero ?? 0) + 1;
  let ruta: { id: string } | null = null;
  for (let intento = 0; intento < 3 && !ruta; intento++, numero++) {
    const fila = {
      empresa_id: empresaId, numero, repartidor: rep.nombre, repartidor_telefono: rep.telefono, repartidor_id: rep.id,
      token: token(), creado_por: quien.id, creado_por_nombre: quien.nombre,
    };
    const conPartida = input.partida ? { ...fila, partida_nombre: input.partida.nombre.slice(0, 60), partida_lat: input.partida.lat, partida_lng: input.partida.lng } : fila;
    let r = await db().from("entregas_rutas").insert(conPartida).select("id").single();
    // Sin la receta 203 no están las columnas del punto de partida: se guarda la ruta sin él (el orden ya se hizo).
    if (r.error && input.partida && /partida_/.test(r.error.message)) r = await db().from("entregas_rutas").insert(fila).select("id").single();
    if (!r.error) ruta = r.data as { id: string };
    else if (!/duplicate|unique/i.test(r.error.message)) return { ok: false, mensaje: "No se pudo crear la ruta" };
  }
  if (!ruta) return { ok: false, mensaje: "No se pudo crear la ruta, probá de nuevo" };
  const ins = await db().from("entregas_paradas").insert(orden.map((p, i) => ({
    empresa_id: empresaId, ruta_id: ruta!.id, pedido_id: p.id, secuencia: i + 1, seguimiento_token: token(),
  })));
  if (ins.error) {
    await db().from("entregas_rutas").delete().eq("id", ruta.id);
    return { ok: false, mensaje: /duplicate|unique/i.test(ins.error.message) ? "Algún pedido ya salió en otra ruta" : "No se pudo crear la ruta" };
  }
  const lista = await listarRutas(empresaId);
  const creada = lista.find((r) => r.id === ruta!.id);
  return creada ? { ok: true, ruta: creada } : { ok: false, mensaje: "La ruta se creó pero no se pudo leer" };
}

/**
 * Suma pedidos a una ruta que ya está en curso (sin anularla): van al final; con `ordenar`, las entregas
 * que todavía no salieron se reordenan por cercanía desde la última que salió (o el punto de partida).
 */
export async function agregarARuta(
  empresaId: string, rutaId: string, pedidoIds: string[], ordenar: boolean, aCaja: (pedidoId: string) => Promise<string | null>,
): Promise<string | null> {
  const ids = [...new Set(pedidoIds)];
  if (!ids.length) return "Elegí al menos un pedido";
  let { data: r, error: eR } = await db().from("entregas_rutas").select("id, estado, partida_lat, partida_lng").eq("empresa_id", empresaId).eq("id", rutaId).maybeSingle();
  if (eR) ({ data: r } = await db().from("entregas_rutas").select("id, estado").eq("empresa_id", empresaId).eq("id", rutaId).maybeSingle());  // sin la receta 203
  const ruta = r as { id: string; estado: string; partida_lat?: number | null; partida_lng?: number | null } | null;
  if (!ruta) return "Ruta no encontrada";
  if (ruta.estado !== "activa") return "La ruta ya está cerrada: armá una nueva";
  const listos = await pedidosParaRuta(empresaId, ids, aCaja);
  if (typeof listos === "string") return listos;

  const { data: ps } = await db().from("entregas_paradas").select("id, secuencia, estado, pedido:pedidos_mostrador!pedido_id(ubicacion)").eq("ruta_id", rutaId).order("secuencia");
  const actuales = (ps ?? []) as unknown as { id: string; secuencia: number; estado: string; pedido: { ubicacion: string | null } | null }[];
  const ultima = actuales.reduce((m, p) => Math.max(m, p.secuencia), 0);
  const ins = await db().from("entregas_paradas").insert(listos.map((p, i) => ({
    empresa_id: empresaId, ruta_id: rutaId, pedido_id: p.id, secuencia: ultima + i + 1, seguimiento_token: token(),
  }))).select("id, secuencia, estado, pedido_id");
  if (ins.error) return /duplicate|unique/i.test(ins.error.message) ? "Algún pedido ya salió en otra ruta" : "No se pudieron sumar los pedidos";
  if (!ordenar) return null;

  // Reordenar lo que falta salir: las que ya salieron quedan primero, en su orden.
  const nuevas = (ins.data ?? []) as { id: string; secuencia: number; estado: string; pedido_id: string }[];
  const todas = [
    ...actuales.map((p) => ({ id: p.id, secuencia: p.secuencia, estado: p.estado, ubicacion: p.pedido?.ubicacion ?? null })),
    ...nuevas.map((p) => ({ id: p.id, secuencia: p.secuencia, estado: p.estado, ubicacion: listos.find((x) => x.id === p.pedido_id)?.ubicacion ?? null })),
  ];
  const salieron = todas.filter((p) => p.estado !== "asignado");
  const faltan = todas.filter((p) => p.estado === "asignado");
  const desde = [...salieron].reverse().map((p) => coordenadas(p.ubicacion)).find(Boolean)
    ?? (ruta.partida_lat != null && ruta.partida_lng != null ? ([ruta.partida_lat, ruta.partida_lng] as [number, number]) : null);
  const orden = [...salieron, ...ordenarPorCercania(faltan, desde)];
  const ahora = new Date().toISOString();
  for (let k = 0; k < orden.length; k++) {
    if (orden[k].secuencia === k + 1) continue;
    await db().from("entregas_paradas").update({ secuencia: k + 1, updated_at: ahora }).eq("id", orden[k].id);
  }
  return null;
}

/**
 * Cambia el orden de una entrega en una ruta activa (ej. está cerca pero la quiere más tarde): "arriba" /
 * "abajo" la intercambia con la vecina; "final" la manda al final. Solo las que todavía no salieron.
 */
export async function moverParada(empresaId: string, rutaId: string, pedidoId: string, a: "arriba" | "abajo" | "final"): Promise<string | null> {
  const { data: r } = await db().from("entregas_rutas").select("estado").eq("empresa_id", empresaId).eq("id", rutaId).maybeSingle();
  if (!r) return "Ruta no encontrada";
  if ((r as { estado: string }).estado !== "activa") return "La ruta ya está cerrada";
  const { data } = await db().from("entregas_paradas").select("id, pedido_id, secuencia, estado").eq("ruta_id", rutaId).order("secuencia");
  const ps = (data ?? []) as { id: string; pedido_id: string; secuencia: number; estado: string }[];
  const i = ps.findIndex((p) => p.pedido_id === pedidoId);
  if (i < 0) return "Ese pedido no está en la ruta";
  if (ps[i].estado !== "asignado") return "Esa entrega ya salió: no se puede mover";
  const orden = [...ps];
  if (a === "final") orden.push(orden.splice(i, 1)[0]);
  else {
    const j = a === "arriba" ? i - 1 : i + 1;
    if (j < 0 || j >= orden.length) return null;
    if (orden[j].estado !== "asignado") return "No se puede pasar adelante de una entrega que ya salió";
    [orden[i], orden[j]] = [orden[j], orden[i]];
  }
  const ahora = new Date().toISOString();
  for (let k = 0; k < orden.length; k++) {
    if (orden[k].secuencia === k + 1) continue;
    const { error } = await db().from("entregas_paradas").update({ secuencia: k + 1, updated_at: ahora }).eq("id", orden[k].id);
    if (error) return "No se pudo cambiar el orden";
  }
  return null;
}

/** Comentario de la tienda para el delivery (receta 204): de toda la ruta (pedidoId null) o de una entrega. Vacío lo borra. */
export async function comentarRuta(empresaId: string, rutaId: string, pedidoId: string | null, texto: string): Promise<string | null> {
  const { data: r } = await db().from("entregas_rutas").select("id").eq("empresa_id", empresaId).eq("id", rutaId).maybeSingle();
  if (!r) return "Ruta no encontrada";
  const comentario = texto.trim().slice(0, 500) || null;
  const ahora = new Date().toISOString();
  const { error } = pedidoId
    ? await db().from("entregas_paradas").update({ comentario, updated_at: ahora }).eq("ruta_id", rutaId).eq("pedido_id", pedidoId)
    : await db().from("entregas_rutas").update({ comentario, updated_at: ahora }).eq("id", rutaId);
  if (error) return /comentario/.test(error.message) ? "Falta aplicar la receta 204 (comentarios para el delivery)" : "No se pudo guardar el comentario";
  return null;
}

/** Anula una ruta: lo que no salió vuelve a "Por preparar"; lo que iba en camino queda como no entregado. */
export async function anularRuta(empresaId: string, rutaId: string): Promise<string | null> {
  const { data } = await db().from("entregas_rutas").select("id, estado").eq("empresa_id", empresaId).eq("id", rutaId).maybeSingle();
  if (!data) return "Ruta no encontrada";
  if ((data as { estado: string }).estado !== "activa") return "La ruta ya está cerrada";
  // Los que no salieron vuelven a "Por preparar" (al armar la ruta habían pasado a caja): así se pueden
  // mandar en otra ruta. Los cobrados no se tocan.
  const { data: sinSalir } = await db().from("entregas_paradas").select("pedido_id").eq("ruta_id", rutaId).eq("estado", "asignado");
  const ids = ((sinSalir ?? []) as { pedido_id: string }[]).map((x) => x.pedido_id);
  if (ids.length) {
    await db().from("pedidos_mostrador").update({ estado: "whatsapp", updated_at: new Date().toISOString() })
      .eq("empresa_id", empresaId).eq("origen", "whatsapp").eq("estado", "en_caja").in("id", ids);
  }
  await db().from("entregas_paradas").delete().eq("ruta_id", rutaId).eq("estado", "asignado");
  await db().from("entregas_paradas").update({ estado: "no_entregado", motivo: "Ruta anulada", updated_at: new Date().toISOString() }).eq("ruta_id", rutaId).eq("estado", "en_camino");
  await db().from("entregas_rutas").update({ estado: "anulada", updated_at: new Date().toISOString() }).eq("id", rutaId);
  return null;
}

// ── Público: el delivery ─────────────────────────────────────────────────────
export type ParadaPublica = {
  id: string; secuencia: number; estado: EstadoParada; motivo: string | null; llego_at: string | null; etiqueta: string; cliente: string; telefono: string | null;
  direccion: string | null; ubicacion: [number, number] | null; nota: string | null; items: { cantidad: number; nombre: string }[];
  cobrar: number; envio: { gratis: boolean; monto: number | null } | null; paga_total: boolean;
  /** Km en línea recta desde la parada anterior (o desde el punto de partida, la primera). */
  km: number | null;
  /** Receta 204: comentario de la tienda para esta entrega. */
  comentario: string | null;
  /** Cuándo salió hacia esta entrega y cuándo la entregó (o la cerró). */
  en_camino_at?: string | null;
  entregado_at?: string | null;
};
export type RutaPublica = {
  token: string; numero: number; repartidor: string; estado: string; tienda: string; creado_at: string; paradas: ParadaPublica[];
  /** Desde dónde sale (receta 203). */
  partida: { nombre: string; ubicacion: [number, number] } | null;
  /** Receta 204: comentario de la tienda para toda la ruta. */
  comentario: string | null;
};

async function nombreTienda(empresaId: string): Promise<string> {
  const { data } = await db().from("bot_vendedor_config").select("tienda").eq("empresa_id", empresaId).maybeSingle();
  const t = (data as { tienda?: string | null } | null)?.tienda?.trim();
  if (t) return t;
  const { data: e } = await db().from("empresas").select("nombre").eq("id", empresaId).maybeSingle();
  return (e as { nombre?: string } | null)?.nombre ?? "";
}

export async function rutaPorToken(tk: string): Promise<(RutaPublica & { id: string; empresa_id: string; repartidor_id: string | null }) | null> {
  if (!TOKEN_ENTREGA_RE.test(tk)) return null;
  const COLS_RUTA = "id, empresa_id, token, numero, repartidor, repartidor_id, estado, creado_at";
  // Con las recetas 203 (punto de partida) y 204 (comentario); sin ellas, se pide lo que haya.
  let { data, error } = await db().from("entregas_rutas").select(`${COLS_RUTA}, partida_nombre, partida_lat, partida_lng, comentario`).eq("token", tk).maybeSingle();
  if (error) ({ data, error } = await db().from("entregas_rutas").select(`${COLS_RUTA}, partida_nombre, partida_lat, partida_lng`).eq("token", tk).maybeSingle());
  if (error) ({ data, error } = await db().from("entregas_rutas").select(COLS_RUTA).eq("token", tk).maybeSingle());
  const fila = data as {
    id: string; empresa_id: string; token: string; numero: number; repartidor: string; repartidor_id: string | null; estado: string; creado_at: string;
    partida_nombre?: string | null; partida_lat?: number | null; partida_lng?: number | null; comentario?: string | null;
  } | null;
  if (!fila || fila.estado === "anulada") return null;
  const { partida_nombre, partida_lat, partida_lng, comentario, ...ruta } = fila;
  const partida = partida_lat != null && partida_lng != null ? { nombre: partida_nombre || "Punto de partida", ubicacion: [partida_lat, partida_lng] as [number, number] } : null;
  const leerParadas = (conComentario: boolean) =>
    db()
      .from("entregas_paradas")
      .select(`id, secuencia, estado, motivo, llego_at, en_camino_at, entregado_at${conComentario ? ", comentario" : ""}, pedido:pedidos_mostrador!pedido_id(${COLS_PEDIDO}, items:pedido_mostrador_items(cantidad, producto_nombre, orden))`)
      .eq("ruta_id", ruta.id)
      .order("secuencia");
  let { data: ps, error: ePs } = await leerParadas(true);
  if (ePs && /comentario/.test(ePs.message)) ({ data: ps } = await leerParadas(false));
  type P = {
    id: string; secuencia: number; estado: EstadoParada; motivo: string | null; llego_at: string | null; comentario?: string | null;
    en_camino_at?: string | null; entregado_at?: string | null;
    pedido: (FilaPedido & { items: { cantidad: number; producto_nombre: string; orden: number }[] }) | null;
  };
  const senaDef = await senaTienda(ruta.empresa_id);
  const paradas = ((ps ?? []) as unknown as P[]).filter((p) => p.pedido).map((p): ParadaPublica => {
    const ped = p.pedido!;
    const envio = envioDeNota(ped.nota);
    const saldo = saldoPedido(ped, senaDef);
    const pagaTotal = saldo > 0;
    return {
      id: p.id, secuencia: p.secuencia, estado: p.estado, motivo: p.motivo, llego_at: p.llego_at, etiqueta: etiquetaPedido(ped.numero),
      cliente: ped.cliente_nombre ?? "Sin nombre", telefono: ped.contacto_telefono, direccion: direccionLegible(ped.direccion),
      ubicacion: coordenadas(ped.ubicacion), nota: ped.nota,
      items: [...(ped.items ?? [])].sort((a, b) => a.orden - b.orden).map((i) => ({ cantidad: Number(i.cantidad), nombre: i.producto_nombre })),
      cobrar: saldo + (envio?.monto ?? 0), envio, paga_total: pagaTotal, km: null, comentario: p.comentario ?? null,
      en_camino_at: p.en_camino_at ?? null, entregado_at: p.entregado_at ?? null,
    };
  });
  // Distancia de cada parada desde la anterior con mapa (la primera, desde el punto de partida).
  let previo: [number, number] | null = partida?.ubicacion ?? null;
  for (const p of paradas) {
    if (!p.ubicacion) continue;
    if (previo) p.km = Math.round(km(previo, p.ubicacion) * 10) / 10;
    previo = p.ubicacion;
  }
  return { ...ruta, tienda: await nombreTienda(ruta.empresa_id), paradas, partida, comentario: comentario ?? null };
}

/**
 * El delivery marca una parada. En camino → le llega al cliente el link de seguimiento;
 * Entregado → un gracias. Cuando no queda nada pendiente, la ruta se cierra sola.
 */
export async function marcarParada(
  tk: string, paradaId: string, accion: "en_camino" | "llegue" | "entregado" | "no_entregado" | "mas_tarde", motivo: string | null, base: string,
): Promise<string | null> {
  const ruta = await rutaPorToken(tk);
  if (!ruta) return "Ruta no encontrada";
  if (ruta.estado !== "activa") return "Esta ruta ya está cerrada";
  const { data } = await db()
    .from("entregas_paradas")
    .select("id, estado, llego_at, seguimiento_token, pedido:pedidos_mostrador!pedido_id(numero, conversacion_id, cliente_nombre)")
    .eq("id", paradaId)
    .eq("ruta_id", ruta.id)
    .maybeSingle();
  const p = data as unknown as { id: string; estado: EstadoParada; llego_at: string | null; seguimiento_token: string; pedido: { numero: number; conversacion_id: string | null; cliente_nombre: string | null } | null } | null;
  if (!p) return "Parada no encontrada";
  if (p.estado === "entregado" || p.estado === "no_entregado") return "Esa entrega ya está cerrada";
  if (accion === "en_camino" && p.estado === "en_camino") return null;
  // "Llegué": solo avisa al cliente (una vez); la parada sigue en camino hasta que la entregue.
  if (accion === "llegue") {
    if (p.estado !== "en_camino") return "Primero tocá Salgo para allá";
    if (p.llego_at) return null;
    const { data: marcada } = await db().from("entregas_paradas").update({ llego_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq("id", p.id).is("llego_at", null).select("id");
    if (!(marcada ?? []).length) return null;
    const nombreC = p.pedido?.cliente_nombre?.trim().split(/\s+/)[0];
    await avisarAlCliente(p.pedido?.conversacion_id,
      `📍 ${nombreC ? `${nombreC}, ` : ""}${ruta.repartidor} ya llegó con tu pedido *${etiquetaPedido(p.pedido?.numero ?? 0)}*. Salí a recibirlo 🙌`);
    return null;
  }
  // "Más tarde": el cliente no puede ahora. Sigue en la ruta, al final, marcada (motivo "Más tarde…");
  // el delivery lo llama antes de ir. Si nadie la resuelve en el día, a las 19 h pasa sola a no entregada.
  if (accion === "mas_tarde") {
    const { data: ult } = await db().from("entregas_paradas").select("secuencia").eq("ruta_id", ruta.id).order("secuencia", { ascending: false }).limit(1);
    const fin = ((ult ?? []) as { secuencia: number }[])[0]?.secuencia ?? 0;
    const { error } = await db().from("entregas_paradas").update({
      estado: "asignado", motivo: `${MARCA_MAS_TARDE}${motivo?.trim() ? `: ${motivo.trim().slice(0, 150)}` : ""}`,
      llego_at: null, secuencia: fin + 1, updated_at: new Date().toISOString(),
    }).eq("id", p.id).eq("estado", p.estado);
    if (error) return "No se pudo guardar";
    const nombreC = p.pedido?.cliente_nombre?.trim().split(/\s+/)[0];
    await avisarAlCliente(p.pedido?.conversacion_id,
      `🕐 ${nombreC ? `${nombreC}, te` : "Te"} llevamos tu pedido *${etiquetaPedido(p.pedido?.numero ?? 0)}* más tarde. Escribinos por acá cuando puedas recibirlo y ${ruta.repartidor} pasa 🙌`);
    return null;
  }
  if (accion === "no_entregado" && !motivo?.trim()) return "Contá por qué no se entregó";
  const ahora = new Date().toISOString();
  const cambio =
    accion === "en_camino" ? { estado: "en_camino", en_camino_at: ahora, motivo: null }
    : accion === "entregado" ? { estado: "entregado", entregado_at: ahora }
    : { estado: "no_entregado", motivo: motivo!.trim().slice(0, 200) };
  const { error } = await db().from("entregas_paradas").update({ ...cambio, updated_at: ahora }).eq("id", p.id).eq("estado", p.estado);
  if (error) return "No se pudo guardar";
  // No se entregó: el pedido vuelve a "Por preparar" ya (si se quedara en caja, al otro día figura vencido).
  if (accion === "no_entregado") await volverAPreparar(ruta.empresa_id, paradaId);

  const { data: quedan } = await db().from("entregas_paradas").select("id").eq("ruta_id", ruta.id).in("estado", ["asignado", "en_camino"]).limit(1);
  if (!(quedan ?? []).length) await db().from("entregas_rutas").update({ estado: "finalizada", finalizada_at: ahora, updated_at: ahora }).eq("id", ruta.id);

  const etiqueta = etiquetaPedido(p.pedido?.numero ?? 0);
  const nombre = p.pedido?.cliente_nombre?.trim().split(/\s+/)[0];
  if (accion === "en_camino") {
    await avisarAlCliente(p.pedido?.conversacion_id,
      `🛵 ${nombre ? `${nombre}, tu` : "Tu"} pedido *${etiqueta}* ya está en camino. Lo lleva ${ruta.repartidor}.\n\nSeguilo acá: ${base}/seguimiento/${p.seguimiento_token}`);
  } else if (accion === "entregado") {
    await avisarAlCliente(p.pedido?.conversacion_id, `✅ Tu pedido *${etiqueta}* fue entregado. Gracias por tu compra${ruta.tienda ? ` en ${ruta.tienda}` : ""}! 🙌`);
  }
  return null;
}

/** El pedido de una entrega que no salió bien vuelve a "Por preparar" (de caja a whatsapp), para otra ruta. */
async function volverAPreparar(empresaId: string, paradaId: string): Promise<void> {
  const { data } = await db().from("entregas_paradas").select("pedido_id").eq("id", paradaId).maybeSingle();
  const pid = (data as { pedido_id?: string } | null)?.pedido_id;
  if (!pid) return;
  await db().from("pedidos_mostrador").update({ estado: "whatsapp", updated_at: new Date().toISOString() })
    .eq("empresa_id", empresaId).eq("id", pid).eq("origen", "whatsapp").eq("estado", "en_caja");
}

/** Marca de una entrega pospuesta: el motivo empieza así mientras sigue asignada. */
export const MARCA_MAS_TARDE = "Más tarde";
export const esMasTarde = (motivo: string | null | undefined) => !!motivo && motivo.startsWith(MARCA_MAS_TARDE);

/**
 * Las entregas que quedaron "Más tarde" y nadie resolvió en el día: desde las 19 h (Paraguay) pasan a no
 * entregadas (el pedido vuelve a Por preparar para otra ruta), la ruta se cierra si no queda nada y se
 * avisa en la campanita a los administradores. La corre el pump cada 5 minutos.
 */
export async function cerrarMasTardeVencidas(): Promise<number> {
  const hora = Number(new Date().toLocaleString("en-US", { timeZone: "America/Asuncion", hour: "numeric", hour12: false }));
  if (hora < 19) return 0;
  const { data } = await db().from("entregas_paradas")
    .select("id, ruta_id, empresa_id, motivo, pedido:pedidos_mostrador!pedido_id(numero, cliente_nombre), ruta:entregas_rutas!ruta_id(estado, numero, repartidor)")
    .eq("estado", "asignado").like("motivo", `${MARCA_MAS_TARDE}%`).limit(200);
  type F = { id: string; ruta_id: string; empresa_id: string; motivo: string; pedido: { numero: number; cliente_nombre: string | null } | null; ruta: { estado: string; numero: number; repartidor: string } | null };
  const vencidas = ((data ?? []) as unknown as F[]).filter((f) => f.ruta?.estado === "activa");
  const ahora = new Date().toISOString();
  for (const f of vencidas) {
    await db().from("entregas_paradas").update({ estado: "no_entregado", motivo: "El cliente pidió más tarde y no respondió", updated_at: ahora }).eq("id", f.id).eq("estado", "asignado");
    await volverAPreparar(f.empresa_id, f.id);
    const { data: quedan } = await db().from("entregas_paradas").select("id").eq("ruta_id", f.ruta_id).in("estado", ["asignado", "en_camino"]).limit(1);
    if (!(quedan ?? []).length) await db().from("entregas_rutas").update({ estado: "finalizada", finalizada_at: ahora, updated_at: ahora }).eq("id", f.ruta_id);
    const { data: admins } = await db().from("usuarios").select("id").eq("empresa_id", f.empresa_id).eq("activo", true).eq("rol", "ADMIN");
    const etiqueta = etiquetaPedido(f.pedido?.numero ?? 0);
    const filas = ((admins ?? []) as { id: string }[]).map((u) => ({
      empresa_id: f.empresa_id, usuario_id: u.id, tipo: "entrega", bandeja: "general",
      titulo: `🕐 ${etiqueta} no se entregó: el cliente pidió más tarde y no respondió`,
      cuerpo: `${f.pedido?.cliente_nombre ?? "Cliente"} · ruta ${f.ruta?.numero} (${f.ruta?.repartidor}). Volvió a Por preparar para otra ruta.`,
      url: "/caja/pedidos-whatsapp",
    }));
    if (filas.length) await db().from("usuario_notificaciones").insert(filas);
  }
  return vencidas.length;
}

/** La posición del celular del delivery (mientras tiene su link abierto). */
export async function guardarUbicacion(tk: string, lat: number, lng: number, precision: number | null): Promise<string | null> {
  if (!TOKEN_ENTREGA_RE.test(tk)) return "Ruta no encontrada";
  if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) return "Ubicación inválida";
  const { data, error } = await db().from("entregas_rutas")
    .update({ ubic_lat: lat, ubic_lng: lng, ubic_precision: precision, ubic_at: new Date().toISOString() })
    .eq("token", tk).eq("estado", "activa").select("id, repartidor_id");
  if (error) return "No se pudo guardar la ubicación";
  const r = ((data ?? []) as { repartidor_id: string | null }[])[0];
  if (!r) return "Esta ruta ya está cerrada";
  if (r.repartidor_id) await db().from("entregas_repartidores").update({ ubic_lat: lat, ubic_lng: lng, ubic_precision: precision, ubic_at: new Date().toISOString() }).eq("id", r.repartidor_id);
  return null;
}

// ── Público: la página fija del delivery ─────────────────────────────────────
export type Ganancia = { monto: number; entregas: number };
export type PaginaRepartidor = {
  nombre: string; tienda: string; rutas: RutaPublica[];
  /** Lo que ganó con los envíos de lo que entregó: hoy, esta semana (desde el lunes), este mes y en total. */
  ganancias?: { hoy: Ganancia; semana: Ganancia; mes: Ganancia; total: Ganancia };
  /** Receta 206: lo que retiró hoy del local, lo que entregó y lo que tiene en mano (null sin la receta). */
  stock?: EnMano | null;
};

/** La página fija del delivery de una ruta (/delivery/<token>), o null si la ruta no tiene delivery con página. */
export async function tokenDeliveryDeRuta(tk: string): Promise<string | null> {
  if (!TOKEN_ENTREGA_RE.test(tk)) return null;
  const { data } = await db().from("entregas_rutas").select("repartidor_id").eq("token", tk).maybeSingle();
  const rid = (data as { repartidor_id?: string | null } | null)?.repartidor_id;
  if (!rid) return null;
  const { data: r } = await db().from("entregas_repartidores").select("token, activo").eq("id", rid).maybeSingle();
  const rep = r as { token: string; activo: boolean } | null;
  return rep?.activo ? rep.token : null;
}

async function repartidorPorToken(tk: string): Promise<{ id: string; empresa_id: string; nombre: string } | null> {
  if (!TOKEN_ENTREGA_RE.test(tk)) return null;
  const { data } = await db().from("entregas_repartidores").select("id, empresa_id, nombre, activo").eq("token", tk).maybeSingle();
  const r = data as { id: string; empresa_id: string; nombre: string; activo: boolean } | null;
  return r?.activo ? r : null;
}

/** Sus rutas activas y las que terminó en las últimas 12 h (para que vea lo hecho del día). */
export async function paginaRepartidor(tk: string): Promise<PaginaRepartidor | null> {
  const rep = await repartidorPorToken(tk);
  if (!rep) return null;
  const desde = new Date(Date.now() - 12 * 3_600_000).toISOString();
  const { data } = await db().from("entregas_rutas").select("token")
    .eq("repartidor_id", rep.id).or(`estado.eq.activa,finalizada_at.gte.${desde}`).neq("estado", "anulada")
    .order("creado_at", { ascending: true }).limit(10);
  const rutas = (await Promise.all(((data ?? []) as { token: string }[]).map((r) => rutaPorToken(r.token))))
    .filter((r): r is NonNullable<typeof r> => !!r)
    .map(({ id: _i, empresa_id: _e, repartidor_id: _r, ...pub }) => pub);
  const stock = await enManoRepartidor(rep.empresa_id, rep.id).catch(() => null);
  return { nombre: rep.nombre, tienda: await nombreTienda(rep.empresa_id), rutas, ganancias: await gananciasRepartidor(rep.id), stock };
}

/** El delivery anota desde su página que retiró (o devolvió) productos del local (receta 206). */
export async function anotarRetiroDelivery(tk: string, tipo: "retiro" | "devolucion" | "encomienda", cantidad: number, nota: string | null): Promise<string | null> {
  const rep = await repartidorPorToken(tk);
  if (!rep) return "Delivery no encontrado";
  return anotarRetiro({ empresaId: rep.empresa_id, repartidorId: rep.id, tipo, cantidad, nota, origen: "delivery", usuarioNombre: rep.nombre });
}

/** Lo ganado por un delivery con los envíos de sus entregas (el envío lo paga el cliente al recibir). */
export async function gananciasRepartidor(repartidorId: string): Promise<NonNullable<PaginaRepartidor["ganancias"]>> {
  const vacio = () => ({ monto: 0, entregas: 0 });
  const g = { hoy: vacio(), semana: vacio(), mes: vacio(), total: vacio() };
  const { data: rs } = await db().from("entregas_rutas").select("id").eq("repartidor_id", repartidorId).neq("estado", "anulada").limit(2000);
  const ids = ((rs ?? []) as { id: string }[]).map((r) => r.id);
  if (!ids.length) return g;
  const filas: { entregado_at: string | null; pedido: { nota: string | null } | null }[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await db().from("entregas_paradas").select("entregado_at, pedido:pedidos_mostrador!pedido_id(nota)")
      .in("ruta_id", ids.slice(i, i + 200)).eq("estado", "entregado").limit(5000);
    filas.push(...((data ?? []) as unknown as typeof filas));
  }
  const dia = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/Asuncion" });
  const hoy = dia(new Date().toISOString());
  const d = new Date(`${hoy}T12:00:00-03:00`);
  const lunes = dia(new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * 86_400_000).toISOString());
  const mes = `${hoy.slice(0, 8)}01`;
  for (const f of filas) {
    const e = envioDeNota(f.pedido?.nota);
    const monto = e && !e.gratis ? e.monto ?? 0 : 0;
    const sumar = (x: Ganancia) => { x.monto += monto; x.entregas += 1; };
    sumar(g.total);
    if (!f.entregado_at) continue;
    const de = dia(f.entregado_at);
    if (de >= mes) sumar(g.mes);
    if (de >= lunes) sumar(g.semana);
    if (de === hoy) sumar(g.hoy);
  }
  return g;
}

// ── Panel de control de deliverys (Caja › Deliverys en vivo) ─────────────────
export type DeliveryEnVivo = {
  ruta_id: string; numero: number; repartidor: string; telefono: string | null; estado: string; creado_at: string; creado_por: string | null;
  link: string; comentario: string | null;
  /** Última posición del celular del delivery (si compartió el GPS). */
  ubicacion: { lat: number; lng: number; at: string; precision: number | null } | null;
  partida: { nombre: string; ubicacion: [number, number] } | null;
  paradas: ParadaPublica[];
};

/** Las rutas en curso y las terminadas hoy, con la posición de cada delivery y todo el detalle de sus entregas. */
export async function panelDeliverys(empresaId: string, base: string): Promise<DeliveryEnVivo[]> {
  const hoy = new Date().toLocaleDateString("en-CA", { timeZone: "America/Asuncion" });
  const desde = new Date(`${hoy}T00:00:00-03:00`).toISOString();
  const { data } = await db().from("entregas_rutas")
    .select("id, token, numero, repartidor, repartidor_id, repartidor_telefono, estado, creado_at, creado_por_nombre, ubic_lat, ubic_lng, ubic_precision, ubic_at")
    .eq("empresa_id", empresaId).neq("estado", "anulada").or(`estado.eq.activa,creado_at.gte.${desde}`)
    .order("estado", { ascending: true }).order("creado_at", { ascending: false }).limit(20);
  type R = {
    id: string; token: string; numero: number; repartidor: string; repartidor_id: string | null; repartidor_telefono: string | null; estado: string;
    creado_at: string; creado_por_nombre: string | null; ubic_lat: number | null; ubic_lng: number | null; ubic_precision: number | null; ubic_at: string | null;
  };
  const rutas = (data ?? []) as R[];
  // La posición más nueva: la de la ruta o la del delivery (página fija).
  const repIds = [...new Set(rutas.map((r) => r.repartidor_id).filter((x): x is string => !!x))];
  const { data: reps } = repIds.length
    ? await db().from("entregas_repartidores").select("id, token, telefono, ubic_lat, ubic_lng, ubic_precision, ubic_at").in("id", repIds)
    : { data: [] };
  const porRep = new Map(((reps ?? []) as { id: string; token: string; telefono: string | null; ubic_lat: number | null; ubic_lng: number | null; ubic_precision: number | null; ubic_at: string | null }[]).map((x) => [x.id, x]));
  const salida: DeliveryEnVivo[] = [];
  for (const r of rutas) {
    const pub = await rutaPorToken(r.token);
    if (!pub) continue;
    const rep = r.repartidor_id ? porRep.get(r.repartidor_id) : undefined;
    const cand = [
      r.ubic_lat != null && r.ubic_lng != null && r.ubic_at ? { lat: r.ubic_lat, lng: r.ubic_lng, at: r.ubic_at, precision: r.ubic_precision } : null,
      rep?.ubic_lat != null && rep?.ubic_lng != null && rep?.ubic_at ? { lat: rep.ubic_lat, lng: rep.ubic_lng, at: rep.ubic_at, precision: rep.ubic_precision } : null,
    ].filter((x): x is NonNullable<typeof x> => !!x).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
    salida.push({
      ruta_id: r.id, numero: r.numero, repartidor: r.repartidor, telefono: r.repartidor_telefono ?? rep?.telefono ?? null, estado: r.estado,
      creado_at: r.creado_at, creado_por: r.creado_por_nombre, link: rep?.token ? `${base}/delivery/${rep.token}` : `${base}/ruta/${r.token}`, comentario: pub.comentario,
      ubicacion: cand[0] ?? null, partida: pub.partida, paradas: pub.paradas,
    });
  }
  return salida;
}

/** La ubicación desde la página fija: queda en el delivery y en todas sus rutas activas. */
export async function guardarUbicacionRepartidor(tk: string, lat: number, lng: number, precision: number | null): Promise<string | null> {
  const rep = await repartidorPorToken(tk);
  if (!rep) return "Delivery no encontrado";
  if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) return "Ubicación inválida";
  const u = { ubic_lat: lat, ubic_lng: lng, ubic_precision: precision, ubic_at: new Date().toISOString() };
  await db().from("entregas_repartidores").update(u).eq("id", rep.id);
  await db().from("entregas_rutas").update(u).eq("repartidor_id", rep.id).eq("estado", "activa");
  return null;
}

// ── Público: el cliente ──────────────────────────────────────────────────────
export type SeguimientoPublico = {
  etiqueta: string; tienda: string; cliente: string; estado: EstadoParada; repartidor: string; motivo: string | null;
  pedido_at: string; pago_at: string | null; en_camino_at: string | null; entregado_at: string | null; direccion: string | null;
  items: { cantidad: number; nombre: string }[];
  llego_at: string | null;
  /** Mientras está en camino: dónde está el delivery (si compartió su ubicación hace poco) y adónde va. */
  delivery: { lat: number; lng: number; at: string } | null;
  destino: [number, number] | null;
  /** Lo que paga al recibir: el envío (y el pedido, si no lo transfirió). */
  envio: { gratis: boolean; monto: number | null } | null;
  paga_al_recibir: number;
  total: number;
  /** El WhatsApp de la tienda (el del bot), para "Escribinos". */
  whatsapp_tienda: string | null;
};

async function whatsappTienda(empresaId: string): Promise<string | null> {
  const { data } = await db().from("bot_vendedor_config").select("canal_id").eq("empresa_id", empresaId).maybeSingle();
  const canal = (data as { canal_id?: string | null } | null)?.canal_id;
  if (!canal) return null;
  const { data: c } = await db().from("chat_canales").select("identificador").eq("id", canal).maybeSingle();
  const t = ((c as { identificador?: string | null } | null)?.identificador ?? "").replace(/\D/g, "");
  return t.length >= 8 ? t : null;
}

/** Una ubicación más vieja que esto no se muestra (el delivery cerró el link o se quedó sin señal). */
const UBIC_VIGENTE_MS = 10 * 60_000;

export async function seguimientoPorToken(tk: string): Promise<SeguimientoPublico | null> {
  if (!TOKEN_ENTREGA_RE.test(tk)) return null;
  const { data } = await db()
    .from("entregas_paradas")
    .select("estado, motivo, en_camino_at, entregado_at, llego_at, empresa_id, ruta:entregas_rutas!ruta_id(repartidor, estado, ubic_lat, ubic_lng, ubic_at), pedido:pedidos_mostrador!pedido_id(numero, cliente_nombre, creado_at, comprobante_at, direccion, ubicacion, nota, total, forma_pago, sena_pct, items:pedido_mostrador_items(cantidad, producto_nombre, orden))")
    .eq("seguimiento_token", tk)
    .maybeSingle();
  type F = {
    estado: EstadoParada; motivo: string | null; en_camino_at: string | null; entregado_at: string | null; llego_at: string | null; empresa_id: string;
    ruta: { repartidor: string; estado: string; ubic_lat: number | null; ubic_lng: number | null; ubic_at: string | null } | null;
    pedido: { numero: number; cliente_nombre: string | null; creado_at: string; comprobante_at: string | null; direccion: string | null; ubicacion: string | null; nota: string | null; total: number; forma_pago: string | null; sena_pct: number | null; items: { cantidad: number; producto_nombre: string; orden: number }[] } | null;
  };
  const f = data as unknown as F | null;
  if (!f?.pedido || !f.ruta) return null;
  // Si la ruta se anuló antes de salir, para el cliente sigue "preparándose".
  const estado: EstadoParada = f.ruta.estado === "anulada" && f.estado !== "entregado" ? "asignado" : f.estado;
  return {
    etiqueta: etiquetaPedido(f.pedido.numero), tienda: await nombreTienda(f.empresa_id), cliente: f.pedido.cliente_nombre?.trim().split(/\s+/)[0] ?? "",
    estado, repartidor: f.ruta.repartidor, motivo: estado === "no_entregado" ? f.motivo : null,
    pedido_at: f.pedido.creado_at, pago_at: f.pedido.comprobante_at, en_camino_at: f.en_camino_at, entregado_at: f.entregado_at,
    direccion: direccionLegible(f.pedido.direccion),
    llego_at: estado === "en_camino" ? f.llego_at : null,
    delivery:
      estado === "en_camino" && f.ruta.ubic_lat != null && f.ruta.ubic_lng != null && f.ruta.ubic_at && Date.now() - Date.parse(f.ruta.ubic_at) < UBIC_VIGENTE_MS
        ? { lat: f.ruta.ubic_lat, lng: f.ruta.ubic_lng, at: f.ruta.ubic_at }
        : null,
    destino: coordenadas(f.pedido.ubicacion),
    envio: envioDeNota(f.pedido.nota),
    paga_al_recibir: saldoPedido(f.pedido, await senaTienda(f.empresa_id)) + (envioDeNota(f.pedido.nota)?.monto ?? 0),
    total: Number(f.pedido.total),
    whatsapp_tienda: await whatsappTienda(f.empresa_id),
    items: [...(f.pedido.items ?? [])].sort((a, b) => a.orden - b.orden).map((i) => ({ cantidad: Number(i.cantidad), nombre: i.producto_nombre })),
  };
}
