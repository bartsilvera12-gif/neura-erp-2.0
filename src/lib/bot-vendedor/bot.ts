/**
 * Bot vendedor por WhatsApp (receta 172). Solo servidor (service_role).
 *
 * El cliente escribe, elige una categoría y el bot pasa a ser el VENDEDOR de esa categoría, con las
 * instrucciones que la tienda cargó para ella (Omnicanal › Bot vendedor). Muestra productos con
 * precio y stock del ERP, arma el carrito y toma el pedido: envío o retiro, y pago al recibir o por
 * transferencia (con la foto del comprobante). El pedido cae en Caja › Pedidos de WhatsApp.
 *
 * La conversación la lleva Claude con herramientas; lo que tiene que ser verdad (precios, stock, el
 * pedido) lo deciden la base y este archivo, nunca el modelo.
 *
 * Atiende si: el bot está prendido, el canal es el elegido (o no hay uno elegido), la función Pedidos
 * está activa y nadie de la empresa escribió en el chat en las últimas 12 h (o lo escribió pero
 * después finalizó el chat: Finalizar le devuelve el chat al bot). "Asesor" o el pedido explícito
 * del cliente lo pasan a una persona.
 */
import { MARCA_AVISO_REVISION, MARCA_AVISO_VENTA, MARCA_DEVUELTO_AL_BOT } from "@/lib/bot-vendedor/aviso-venta";
import { agenciasTSI } from "@/lib/bot-vendedor/transportadoras/tsi";
import { coordenadasEnTexto, linkDeMaps, lugarDeUbicacion, textoLugar, ubicacionDeLinkMaps } from "@/lib/bot-vendedor/geo";
import Anthropic from "@anthropic-ai/sdk";
import { systemClient } from "@/lib/supabase/clients";
import { conectorPara, type DestinoChat } from "@/modules/conversaciones/conectores";
import { CARTEL_MEDIA } from "@/modules/conversaciones/conectores/normalizadores";
import { leerComprobante, lectorConfigurado } from "@/lib/sorteos/lector-comprobante";
import { CHAT_BUCKET } from "@/lib/conversaciones/servidor";
import { FLUJO_ORIGINAL, guionDelFlujo, type Flujo } from "@/lib/bot-vendedor/flujo";

const MODELO = process.env.BOT_VENDEDOR_MODELO?.trim() || "claude-sonnet-5-5";
const HUMANO_MS = 12 * 60 * 60 * 1000;
/** Tope de respuestas del bot por chat y por día (cuida el saldo de la API). */
const HISTORIA = 30;
const VUELTAS_HERRAMIENTAS = 8;

const db = () => systemClient();
const gs = (n: number) => `Gs ${Math.round(Number(n) || 0).toLocaleString("es-PY")}`;
const CARTELES = new Set(Object.values(CARTEL_MEDIA));

// ── Tipos ────────────────────────────────────────────────────────────────────
/** solo_verificar: una cuenta vieja que se sigue aceptando en los comprobantes pero ya no se le pasa a nadie. */
/** texto: cómo se le pasa al cliente, tal cual (si no, se arma con banco, titular, cuenta, CI y alias). */
type Cuenta = { banco?: string; titular?: string; cuenta?: string; documento?: string; alias?: string; solo_verificar?: boolean; texto?: string };
export type ConfigBot = {
  empresa_id: string; activo: boolean; canal_id: string | null; tienda: string | null; instrucciones: string | null;
  envio_activo: boolean; envio_texto: string | null; retiro_activo: boolean; retiro_texto: string | null;
  pago_al_recibir: boolean; pago_transferencia: boolean; cuentas: Cuenta[]; sena_pct?: number | null;
  /** El flujo activo (receta 173); sin flujo activo, el de fábrica. */
  flujo?: Flujo;
};
type Conv = {
  id: string; empresa_id: string; etiquetas: string[] | null;
  canal: { id: string; tipo: string; proveedor: string; identificador: string | null; activo: boolean } | null;
  contacto: { telefono: string | null; nombre: string | null; externo_id: string | null } | null;
};
type Linea = { producto_id: string; cantidad: number };
type Sesion = {
  conversacion_id: string; empresa_id: string; categoria_id: string | null; carrito: Linea[];
  datos: { ubicacion?: string; ubicacion_lugar?: string | null }; paso: "charla" | "pago" | "humano"; pedido_id: string | null;
  turnos_dia: number; turnos_fecha: string | null; updated_at: string;
};
type Categoria = { id: string; nombre: string; descripcion: string | null; bot_instrucciones: string | null };
type Producto = {
  id: string; nombre: string; descripcion: string | null; precio_venta: number; descuento_pct: number; stock_actual: number;
  controla_stock: boolean; tipo_producto: string; imagen_url: string | null; categoria_principal_id: string | null;
};
type Pedido = { id: string; etiqueta: string; total: number; estado: string; whatsapp: { forma_pago: string | null; pago_estado: string | null } | null };

export type EntranteVendedor = {
  conversacion_id: string; mensaje_id: string; tipo: string; contenido: string | null; media_path?: string | null; media_mime?: string | null;
  /** Por QR: el archivo de una foto que llegó después del mensaje (el epígrafe, si tenía, ya se contestó). */
  archivoTardio?: boolean;
  /** Por QR: el texto de una foto (o archivo) cuyo archivo todavía no llegó: se contesta cuando llegue. */
  media_pendiente?: boolean;
  /** Mandar a bot: el mensaje del cliente quedó antes del aviso "te paso con una persona"; va al final de la charla. */
  reubicar?: boolean;
};

// ── Lecturas ─────────────────────────────────────────────────────────────────
async function leerConv(id: string): Promise<Conv | null> {
  const { data } = await db()
    .from("chat_conversaciones")
    .select("id, empresa_id, etiquetas, canal:chat_canales!canal_id(id, tipo, proveedor, identificador, activo), contacto:chat_contactos!contacto_id(telefono, nombre, externo_id)")
    .eq("id", id)
    .maybeSingle();
  return (data as unknown as Conv | null) ?? null;
}

async function configDe(conv: Conv): Promise<ConfigBot | null> {
  if (!conv.canal || conv.canal.tipo !== "whatsapp") return null;
  const [cfg, fun] = await Promise.all([
    db().from("bot_vendedor_config").select("*").eq("empresa_id", conv.empresa_id).maybeSingle(),
    db().from("empresa_funciones").select("pedidos").eq("empresa_id", conv.empresa_id).maybeSingle(),
  ]);
  const c = cfg.data as ConfigBot | null;
  if (!c?.activo || (c.canal_id && c.canal_id !== conv.canal.id)) return null;
  // Sin fila de funciones = Comercio = Pedidos prendida (receta 77).
  if ((fun.data as { pedidos?: boolean } | null)?.pedidos === false) return null;
  return { ...c, cuentas: Array.isArray(c.cuentas) ? c.cuentas : [], flujo: await flujoActivo(conv.empresa_id) };
}

/** El flujo que sigue el bot: el activo de la empresa, o el de fábrica (también si la receta 173 no está). */
export async function flujoActivo(empresaId: string): Promise<Flujo> {
  const { data, error } = await db()
    .from("bot_vendedor_flujos")
    .select("nombre, estilo, nodos, conexiones")
    .eq("empresa_id", empresaId)
    .eq("activo", true)
    .maybeSingle();
  const f = data as Flujo | null;
  if (error || !f || !Array.isArray(f.nodos) || !f.nodos.length) return FLUJO_ORIGINAL;
  return { ...f, conexiones: Array.isArray(f.conexiones) ? f.conexiones : [] };
}

async function leerSesion(conv: Conv): Promise<Sesion> {
  const { data } = await db().from("bot_vendedor_sesiones").select("*").eq("conversacion_id", conv.id).maybeSingle();
  const s = data as Sesion | null;
  return s
    ? { ...s, carrito: Array.isArray(s.carrito) ? s.carrito : [], datos: s.datos ?? {} }
    : { conversacion_id: conv.id, empresa_id: conv.empresa_id, categoria_id: null, carrito: [], datos: {}, paso: "charla", pedido_id: null, turnos_dia: 0, turnos_fecha: null, updated_at: new Date().toISOString() };
}

async function guardarSesion(s: Sesion) {
  const { error } = await db().from("bot_vendedor_sesiones").upsert({
    conversacion_id: s.conversacion_id, empresa_id: s.empresa_id, categoria_id: s.categoria_id, carrito: s.carrito, datos: s.datos,
    paso: s.paso, pedido_id: s.pedido_id, turnos_dia: s.turnos_dia, turnos_fecha: s.turnos_fecha, updated_at: new Date().toISOString(),
  });
  if (error) console.error("[bot-vendedor] sesión", error.message);
}

/** Toma el chat para un turno (dos mensajes seguidos no disparan dos respuestas a la vez). */
async function tomarTurno(conv: Conv): Promise<boolean> {
  await db().from("bot_vendedor_sesiones").upsert({ conversacion_id: conv.id, empresa_id: conv.empresa_id }, { onConflict: "conversacion_id", ignoreDuplicates: true });
  const ahora = new Date();
  const { data } = await db()
    .from("bot_vendedor_sesiones")
    .update({ ocupado_hasta: new Date(ahora.getTime() + 120_000).toISOString() })
    .eq("conversacion_id", conv.id)
    .or(`ocupado_hasta.is.null,ocupado_hasta.lt.${ahora.toISOString()}`)
    .select("conversacion_id");
  return !!data?.length;
}
const soltarTurno = (convId: string) => db().from("bot_vendedor_sesiones").update({ ocupado_hasta: null }).eq("conversacion_id", convId);

async function categoriasVisibles(empresaId: string): Promise<Categoria[]> {
  const { data } = await db()
    .from("categorias_productos")
    .select("id, nombre, descripcion, bot_instrucciones")
    .eq("empresa_id", empresaId)
    .eq("activo", true)
    .eq("bot_visible", true)
    .order("nombre")
    .limit(60);
  return (data ?? []) as Categoria[];
}

const COLS_PRODUCTO = "id, nombre, descripcion, precio_venta, descuento_pct, stock_actual, controla_stock, tipo_producto, imagen_url, categoria_principal_id";
const precioDe = (p: Producto) => Math.round(Number(p.precio_venta) * (1 - Math.max(0, Math.min(Number(p.descuento_pct) || 0, 100)) / 100));
const conStock = (p: Producto) => !p.controla_stock || p.tipo_producto === "menu" || Number(p.stock_actual) > 0;
const disponible = (p: Producto) => (!p.controla_stock || p.tipo_producto === "menu" ? null : Math.max(0, Number(p.stock_actual)));

function vistaProducto(p: Producto) {
  const stock = disponible(p);
  return {
    producto_id: p.id,
    nombre: p.nombre,
    precio: gs(precioDe(p)),
    ...(Number(p.descuento_pct) > 0 ? { precio_lista: gs(Number(p.precio_venta)), descuento: `${Number(p.descuento_pct)}%` } : {}),
    stock: stock === null ? "disponible" : stock > 0 ? `quedan ${stock}` : "sin stock",
    ...(p.descripcion ? { descripcion: p.descripcion.slice(0, 300) } : {}),
    tiene_foto: /^https?:\/\//i.test(p.imagen_url ?? ""),
  };
}

// Una categoría con más productos que esto no se le pasa entera al bot: se le pide que pregunte y busque.
const MAX_POR_CATEGORIA = 40;

/** Cuántos productos a la venta (y con stock, si lo controlan) tiene cada categoría. */
async function contarPorCategoria(empresaId: string, categoriaIds: string[]): Promise<Map<string, number>> {
  const cuentas = await Promise.all(
    categoriaIds.map(async (id) => {
      const { count } = await db()
        .from("productos")
        .select("id", { count: "exact", head: true })
        .eq("empresa_id", empresaId)
        .eq("activo", true)
        .eq("es_vendible", true)
        .neq("tipo_producto", "materia_prima")
        .eq("categoria_principal_id", id)
        .or("controla_stock.eq.false,tipo_producto.eq.menu,stock_actual.gt.0");
      return [id, count ?? 0] as const;
    }),
  );
  return new Map(cuentas);
}

async function productosVendibles(
  empresaId: string,
  filtro: { categorias?: string[]; texto?: string; ids?: string[]; precioMax?: number; orden?: "precio_asc" | "precio_desc" },
  limite = MAX_POR_CATEGORIA,
): Promise<Producto[]> {
  let q = db()
    .from("productos")
    .select(COLS_PRODUCTO)
    .eq("empresa_id", empresaId)
    .eq("activo", true)
    .eq("es_vendible", true)
    .neq("tipo_producto", "materia_prima");
  if (filtro.ids) q = q.in("id", filtro.ids);
  if (filtro.categorias) q = q.in("categoria_principal_id", filtro.categorias.length ? filtro.categorias : ["00000000-0000-0000-0000-000000000000"]);
  if (filtro.texto) {
    // Cada palabra tiene que aparecer, en cualquier orden ("khamrah lattafa" = "LATTAFA KHAMRAH EDP 100ML").
    const palabras = filtro.texto.replace(/[%,()*.:"']/g, " ").split(/\s+/).filter((w) => w.length >= 2).slice(0, 6);
    for (const w of palabras) q = q.or(`nombre.ilike.%${w}%,descripcion.ilike.%${w}%`);
  }
  if (filtro.precioMax && filtro.precioMax > 0) q = q.lte("precio_venta", filtro.precioMax);
  if (filtro.orden) q = q.order("precio_venta", { ascending: filtro.orden === "precio_asc" });
  const { data, error } = await q.order("destacado", { ascending: false }).order("nombre").limit(limite);
  if (error) console.error("[bot-vendedor] productos", error.message);
  return (data ?? []) as Producto[];
}

// ── Envío ────────────────────────────────────────────────────────────────────
function destinoDe(conv: Conv): DestinoChat {
  return {
    canal: { id: conv.canal!.id, tipo: conv.canal!.tipo, proveedor: conv.canal!.proveedor, identificador: conv.canal!.identificador },
    telefono: conv.contacto?.telefono ?? null,
    externoContacto: conv.contacto?.externo_id ?? null,
  };
}

/** Lo que escribe el bot queda en el chat como mensaje saliente sin autor (lo ven los asesores). */
async function enviar(conv: Conv, contenido: string, foto?: { url: string; nombre: string }) {
  if (!conv.canal || !contenido.trim()) return;
  const { data, error } = await db()
    .from("chat_mensajes")
    .insert({ empresa_id: conv.empresa_id, conversacion_id: conv.id, from_me: true, tipo: "texto", contenido, estado_entrega: "pendiente" })
    .select("id")
    .single();
  if (error || !data) {
    console.error("[bot-vendedor] guardar mensaje", error?.message);
    return;
  }
  let estado = "enviado";
  let externo: string | null = null;
  let fallo: string | null = null;
  try {
    const c = conectorPara(conv.canal.proveedor);
    const r = foto
      ? await c.enviarMedia(destinoDe(conv), { tipo: "imagen", mime: "image/jpeg", nombre: foto.nombre, caption: contenido, url: async () => foto.url })
      : await c.enviarTexto(destinoDe(conv), contenido);
    externo = r.externo_id;
    if (conv.canal.proveedor === "simulador") estado = "entregado";
  } catch (e) {
    estado = "fallido";
    fallo = (e as Error).message || "No se pudo enviar";
  }
  await db().from("chat_mensajes").update({ estado_entrega: estado, externo_id: externo, error: fallo }).eq("id", (data as { id: string }).id);
}

/**
 * ¿Alguien del equipo finalizó el chat (botón Finalizar de la bandeja) después de `desde`?
 * Finalizar deja una nota "✅ Conversación finalizada": desde ahí el chat vuelve a ser del bot.
 */
async function finalizadaDespuesDe(convId: string, desde: string): Promise<boolean> {
  const { data } = await db()
    .from("chat_mensajes")
    .select("id")
    .eq("conversacion_id", convId)
    .eq("tipo", "nota")
    // Finalizar la charla o "Mandar a bot" desde la bandeja le devuelven el chat al bot.
    .or(`contenido.like.✅ Conversación finalizada*,contenido.like.${MARCA_DEVUELTO_AL_BOT}*`)
    .gt("created_at", desde)
    .limit(1);
  return !!data?.length;
}

async function pasarAHumano(conv: Conv, s: Sesion, aviso: string | null) {
  s.paso = "humano";
  const etiquetas = new Set(conv.etiquetas ?? []);
  etiquetas.add("Pide asesor");
  await db().from("chat_conversaciones").update({ etiquetas: [...etiquetas], updated_at: new Date().toISOString() }).eq("id", conv.id);
  await guardarSesion(s);
  if (aviso) await enviar(conv, aviso);
}

// ── Historia del chat → mensajes para Claude ─────────────────────────────────
type FilaMsg = { id: string; from_me: boolean; tipo: string; contenido: string | null; media_path: string | null; media_mime?: string | null; created_at: string };

/** Una foto que llegó "como documento" (PNG/JPG sin comprimir: capturas, comprobantes). */
const esFotoDocumento = (m: FilaMsg) => m.tipo === "documento" && /^image\/(jpeg|png|webp|gif)/i.test(m.media_mime ?? "");

function textoDe(m: FilaMsg): string {
  const c = (m.contenido ?? "").trim();
  if (m.tipo === "ubicacion") return `[El cliente compartió su ubicación: ${c}]`;
  if (m.tipo === "imagen" || esFotoDocumento(m) || (CARTELES.has(c) && c === "[imagen]"))
    return c && !CARTELES.has(c) ? `[El cliente mandó una foto con el texto: ${c}]` : "[El cliente mandó una foto]";
  // Audio transcripto (receta: transcribir.ts): se lee como si lo hubiera escrito.
  if (m.tipo === "audio" && c.startsWith("🎤 ")) return `[Audio del cliente, transcripto] ${c.slice(2).trim()}`;
  if (m.tipo === "audio" || c === "[audio]") return "[El cliente mandó un audio: no podés escucharlo, pedile que lo escriba]";
  if (m.tipo === "video" || c === "[video]") return "[El cliente mandó un video]";
  if (m.tipo === "documento" || c === "[documento]") return "[El cliente mandó un archivo]";
  if (m.tipo === "sticker" || c === "[sticker]") return "[sticker]";
  return c;
}

/** Cuándo se finalizó el chat por última vez desde la bandeja (null si nunca): desde ahí el bot arranca de cero. */
async function ultimaFinalizada(convId: string, soloManuales = false): Promise<string | null> {
  let q = db()
    .from("chat_mensajes")
    .select("created_at")
    .eq("conversacion_id", convId)
    .eq("tipo", "nota")
    .like("contenido", "✅ Conversación finalizada%");
  // Los cierres por venta del bot no borran los pedidos de la memoria del bot (el cliente puede preguntar por su pedido).
  if (soloManuales) q = q.not("contenido", "like", `%${CIERRE_BOT}%`);
  const { data } = await q.order("created_at", { ascending: false }).limit(1);
  return (data?.[0] as { created_at: string } | undefined)?.created_at ?? null;
}

const MIMES_IMAGEN = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

/** La foto del cliente como bloque de imagen para Claude (null si no se puede bajar o pesa más de 4 MB). */
async function imagenDelChat(m: FilaMsg): Promise<Anthropic.Beta.BetaImageBlockParam | null> {
  const mime = (m.media_mime ?? "").split(";")[0].trim().toLowerCase();
  if (!m.media_path || !MIMES_IMAGEN.has(mime)) return null;
  try {
    const { data } = await db().storage.from(CHAT_BUCKET).download(m.media_path);
    if (!data || data.size > 4_000_000) return null;
    const b64 = Buffer.from(await data.arrayBuffer()).toString("base64");
    return { type: "image", source: { type: "base64", media_type: mime as "image/jpeg" | "image/png" | "image/webp" | "image/gif", data: b64 } };
  } catch (e) {
    console.error("[bot-vendedor] foto", (e as Error).message);
    return null;
  }
}

async function historia(convId: string, alFinal: string | null = null): Promise<{ mensajes: Anthropic.Beta.BetaMessageParam[]; ultimoEntrante: string | null }> {
  // Un chat finalizado desde la bandeja arranca de cero: la charla de antes (otro pedido, otro catálogo) no se relee.
  const desde = await ultimaFinalizada(convId);
  let q = db()
    .from("chat_mensajes")
    .select("id, from_me, tipo, contenido, media_path, media_mime, created_at")
    .eq("conversacion_id", convId)
    .not("tipo", "in", "(nota,sistema,reaccion)");
  if (desde) q = q.gt("created_at", desde);
  const { data } = await q.order("created_at", { ascending: false }).limit(HISTORIA);
  const filas = ((data ?? []) as FilaMsg[]).reverse();
  // Un mensaje del cliente que llegó mientras el bot mandaba su respuesta pero con hora de WhatsApp anterior
  // a ella: se pone al final, así el bot lo contesta (si no, parece ya contestado y queda sin respuesta).
  const tarde = alFinal ? filas.findIndex((m) => m.id === alFinal && !m.from_me) : -1;
  if (tarde >= 0) filas.push(...filas.splice(tarde, 1));
  // La última foto que mandó el cliente (de la última media hora) va como imagen: así el bot ve qué
  // producto es ("¿este tienen?") en vez de pedirle el nombre.
  const fotoReciente = [...filas].reverse().find(
    (m) => !m.from_me && (m.tipo === "imagen" || esFotoDocumento(m)) && m.media_path && Date.now() - Date.parse(m.created_at) < 30 * 60_000,
  );
  const imagen = fotoReciente ? await imagenDelChat(fotoReciente) : null;
  const mensajes: { role: "user" | "assistant"; content: Anthropic.Beta.BetaContentBlockParam[] }[] = [];
  for (const m of filas) {
    const texto = textoDe(m);
    if (!texto) continue;
    const role = m.from_me ? "assistant" : "user";
    const bloques: Anthropic.Beta.BetaContentBlockParam[] = [];
    if (imagen && m.id === fotoReciente?.id) bloques.push(imagen);
    bloques.push({ type: "text", text: texto });
    const ult = mensajes[mensajes.length - 1];
    if (ult && ult.role === role) ult.content.push(...bloques);
    else mensajes.push({ role, content: bloques });
  }
  while (mensajes.length && mensajes[0].role !== "user") mensajes.shift();
  const ultimo = [...filas].reverse().find((m) => !m.from_me);
  return { mensajes, ultimoEntrante: ultimo?.id ?? null };
}

// ── Instrucciones ────────────────────────────────────────────────────────────
function sistemaFijo(cfg: ConfigBot, categorias: Categoria[]): string {
  const tienda = cfg.tienda?.trim() || "la tienda";
  const entrega = [
    cfg.envio_activo ? `- Envío a domicilio${cfg.envio_texto ? `: ${cfg.envio_texto}` : ""}` : null,
    cfg.retiro_activo ? `- Retiro en el local${cfg.retiro_texto ? `: ${cfg.retiro_texto}` : ""}` : null,
  ].filter(Boolean).join("\n");
  const pago = [
    cfg.pago_al_recibir ? "- al_recibir: paga cuando recibe o retira el pedido" : null,
    cfg.pago_transferencia ? "- transferencia: transfiere y manda la foto del comprobante por este chat" : null,
  ].filter(Boolean).join("\n");
  return [
    `Atendés el WhatsApp de ${tienda}, en Paraguay. Hablás en español de Paraguay, con voseo, cálido y breve: son mensajes de WhatsApp, de 1 a 4 líneas, sin títulos ni tablas. Podés usar *negrita* de WhatsApp y algún emoji, sin exagerar.`,
    "",
    guionDelFlujo(cfg.flujo ?? FLUJO_ORIGINAL),
    "",
    "Fotos: si el cliente manda la foto de un producto, mirala (la última foto te llega como imagen), reconocé la marca y el modelo y buscalo con buscar_productos por esas palabras. Decile qué reconociste. Si no se distingue bien, pedile el nombre. Si la foto es de algo que no vendemos, decilo con amabilidad.",
    "Características conocidas: si preguntan cómo es un producto de marca (las notas de un perfume, si es dulce o fresco, para día o noche), contá lo que se sabe públicamente de ese modelo en 2 o 3 líneas. Si no lo conocés bien, decilo. Precio, stock, descuentos y plazos salen SOLO de las herramientas y de las instrucciones de la tienda.",
    "",
    `Hablás COMO ${tienda}, en primera persona del plural: "lo preparamos", "te confirmamos", "te pasamos la dirección". Nunca hables de "la tienda" como si fuera otra persona ni le digas al cliente que algo lo tiene que ver o coordinar "con la tienda": sos la tienda. Cuando las instrucciones digan "la tienda", traducilo a "nosotros". Si de verdad hace falta una persona, decí "te paso con alguien del equipo".`,
    "",
    "Reglas que valen siempre: nunca te desdigas de algo que ya le confirmaste al cliente (un pedido, un precio); si algo no te cierra, no afirmes que no existe: llamá a pasar_a_humano.",
    "",
    `Categorías de la tienda: ${categorias.length ? categorias.map((c) => c.nombre).join(" · ") : "(todavía no hay categorías cargadas)"}`,
    "",
    `Entrega:\n${entrega || "- A coordinar con la tienda"}`,
    // El guion del flujo pregunta "envío o retiro" y "forma de pago": si hay una sola opción, no se pregunta.
    ...[
    cfg.envio_activo && !cfg.retiro_activo ? "La tienda NO tiene retiro en el local: no lo ofrezcas ni preguntes envío o retiro; es siempre envío (pedí la ciudad y la dirección)." : null,
    !cfg.envio_activo && cfg.retiro_activo ? "La tienda NO hace envíos: no los ofrezcas ni preguntes envío o retiro; es siempre retiro en el local." : null,
    cfg.pago_al_recibir && !cfg.pago_transferencia ? "La única forma de pago es al recibir: no preguntes cómo quiere pagar ni ofrezcas transferencia; avisale que paga al recibir." : null,
    !cfg.pago_al_recibir && cfg.pago_transferencia ? "La única forma de pago es transferencia: no preguntes cómo quiere pagar; avisale que es por transferencia." : null,
    cfg.pago_transferencia && senaPct(cfg) < 100
      ? `Por transferencia se paga una SEÑA del ${senaPct(cfg)}% del total de productos al hacer el pedido; el resto (${100 - senaPct(cfg)}%) se paga al recibir o retirar${cfg.envio_activo ? ", junto con el envío" : ""}. En el resumen antes de confirmar mostrá: total de productos, seña a transferir ahora y saldo a pagar al recibir.`
      : null,
    ].filter((x): x is string => !!x),
    "",
    `Formas de pago (valor para confirmar_pedido):\n${pago || "- al_recibir"}`,
    "",
    "Los precios son en guaraníes (Gs) y ya tienen el IVA. El envío no está en el total del pedido: si tiene costo, decilo aparte tal como figura arriba.",
    cfg.instrucciones?.trim() ? `\nInstrucciones de la tienda:\n${cfg.instrucciones.trim()}` : "",
  ].join("\n");
}

const ESTADO_PEDIDO: Record<string, string> = {
  whatsapp: "recibido, lo estamos preparando", en_caja: "listo, esperando el cobro", cobrado: "cobrado y entregado o listo para entregar", anulado: "anulado",
};

/**
 * Los pedidos que este chat ya hizo (últimos 30 días). El bot ve la charla solo como texto: sin esto,
 * al volver el cliente veía "Pedido confirmado P-0001" en la historia y el carrito vacío, y concluía
 * que el pedido no existía.
 */
type PedidoChat = { etiqueta: string; estado: string; texto: string };

async function pedidosDelChat(convId: string): Promise<PedidoChat[]> {
  // Los pedidos de antes de finalizar el chat no cuentan: el bot arranca de cero (otro cliente, otra prueba).
  const fin = await ultimaFinalizada(convId, true);
  const hace30 = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const { data } = await db()
    .from("pedidos_mostrador")
    .select("id, numero, estado, total, entrega, forma_pago, pago_estado, comprobante_lectura, creado_at, items:pedido_mostrador_items(cantidad, producto_nombre)")
    .eq("conversacion_id", convId)
    .eq("origen", "whatsapp")
    .gte("creado_at", fin && fin > hace30 ? fin : hace30)
    .order("creado_at", { ascending: false })
    .limit(5);
  const filas = (data ?? []) as {
    id: string; numero: number; estado: string; total: number; entrega: string | null; forma_pago: string | null; pago_estado: string | null; creado_at: string;
    comprobante_lectura: { verificacion?: { ok?: boolean; motivos?: string[] } } | null; items: { cantidad: number; producto_nombre: string }[];
  }[];
  // Receta 196: cómo va la entrega con el delivery (si ya salió a reparto).
  const reparto = new Map<string, string>();
  if (filas.length) {
    const { data: ps } = await db()
      .from("entregas_paradas")
      .select("pedido_id, estado, motivo, ruta:entregas_rutas!ruta_id(repartidor, repartidor_telefono, estado)")
      .in("pedido_id", filas.map((x) => x.id))
      .order("creado_at", { ascending: true });
    for (const x of (ps ?? []) as unknown as { pedido_id: string; estado: string; motivo: string | null; ruta: { repartidor: string; repartidor_telefono: string | null; estado: string } | null }[]) {
      if (x.ruta?.estado === "anulada") continue;
      // Si el cliente pide hablar con el delivery, el bot le pasa su número (solo mientras lo lleva).
      const tel = (x.ruta?.repartidor_telefono ?? "").replace(/\D/g, "").replace(/^595/, "0");
      const contacto = tel && (x.estado === "asignado" || x.estado === "en_camino")
        ? ` (si el cliente pide hablar con el delivery, pasale el WhatsApp de ${x.ruta?.repartidor ?? "el delivery"}: ${tel.replace(/^(\d{4})(\d{3})(\d{3})$/, "$1 $2 $3")})` : "";
      reparto.set(x.pedido_id, (
        x.estado === "asignado" ? `ya está en la hoja de ruta de ${x.ruta?.repartidor ?? "el delivery"}, todavía no salió hacia el cliente`
        : x.estado === "en_camino" ? `EN CAMINO: ${x.ruta?.repartidor ?? "el delivery"} ya va hacia el cliente`
        : x.estado === "entregado" ? "ENTREGADO por el delivery"
        : `el delivery no lo pudo entregar (${x.motivo ?? "sin motivo"}); la tienda lo vuelve a mandar`) + contacto);
    }
  }
  return filas.map((p, i) => {
    const min = Math.max(0, Math.round((Date.now() - Date.parse(p.creado_at)) / 60_000));
    const hace = min < 60 ? `hace ${min} min` : min < 1440 ? `hace ${Math.round(min / 60)} h` : `hace ${Math.round(min / 1440)} días`;
    const etiqueta = `P-${String(p.numero).padStart(4, "0")}`;
    const items = (p.items ?? []).map((x) => `${Number(x.cantidad)} × ${x.producto_nombre}`).join(", ");
    // El comprobante puede haber llegado y no estar verificado (otra cuenta, otro monto): ahí NO está
    // confirmado. Antes decía "comprobante recibido (pedido confirmado)" y el bot les confirmaba pagos
    // que estaban en revisión (P-0064 y P-0065, 28/12).
    const ver = p.comprobante_lectura?.verificacion;
    const pago = p.forma_pago !== "transferencia"
      ? "paga al recibir o retirar"
      : p.pago_estado !== "comprobante"
        ? "transferencia, falta el comprobante: está RESERVADO, todavía NO confirmado"
        : ver?.ok
          ? "transferencia, pago VERIFICADO (pedido confirmado)"
          : `transferencia, mandó comprobante pero NO se pudo verificar${ver?.motivos?.length ? ` (${ver.motivos.join("; ")})` : ""}: el equipo lo está REVISANDO. No le digas que está confirmado, que llegó la plata ni cuándo se entrega: decile que alguien del equipo lo revisa y le confirma por acá apenas lo vea`;
    // Un pedido anulado o vencido ya no existe: antes el bot lo veía como "RESERVADO… Estado: anulado",
    // le prometía al cliente cambiarle la ubicación y, al no poder, lo pasaba a una persona (P-0058, 29/12).
    if (p.estado === "anulado" || p.estado === "vencido") {
      return {
        etiqueta,
        estado: p.estado,
        texto: `- *${etiqueta}* (creado ${hace}): ${items}. ANULADO (no se pagó a tiempo): ya NO existe, no se puede modificar ni completar y no lo nombres como vigente. Si el cliente lo quiere igual (cambiar ubicación o ciudad, pagar, mandar el comprobante), armá un pedido NUEVO: agregá los mismos productos al carrito, pedí lo que falte para la entrega (si su ciudad no está en la tabla de nuestro delivery, va por encomienda) y registralo con confirmar_pedido. No lo pases a una persona por esto.`,
      };
    }
    return {
      etiqueta,
      estado: p.estado,
      texto: `- *${etiqueta}* (creado ${hace}${i === 0 ? "; es el último pedido que registraste en esta charla" : ""}): ${items}. Total ${gs(Number(p.total))}. ${p.entrega === "envio" ? "Envío" : "Retiro"}, ${pago}. Estado: ${ESTADO_PEDIDO[p.estado] ?? p.estado}.${reparto.has(p.id) ? ` Entrega: ${reparto.get(p.id)}.` : ""}`,
    };
  });
}

async function sistemaEstado(s: Sesion, categorias: Categoria[]): Promise<string> {
  const cat = categorias.find((c) => c.id === s.categoria_id) ?? null;
  const partes: string[] = [];
  if (cat) {
    partes.push(`Ahora sos el vendedor de *${cat.nombre}*.${cat.descripcion ? ` ${cat.descripcion}` : ""}`);
    if (cat.bot_instrucciones?.trim()) partes.push(`Cómo vende el vendedor de ${cat.nombre}:\n${cat.bot_instrucciones.trim()}`);
  } else {
    partes.push("El cliente todavía no eligió una categoría.");
  }
  // Para los horarios de corte de las entregas ("pedidos hasta las 13 h se entregan hoy").
  const ahora = new Date().toLocaleString("es-PY", { timeZone: "America/Asuncion", weekday: "long", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
  partes.push(`Ahora en Paraguay: ${ahora} h.`);
  partes.push(`Carrito: ${s.carrito.length ? (await resumenCarrito(s)).texto : "vacío"}`);
  const pedidos = await pedidosDelChat(s.conversacion_id);
  // ¿La charla anterior terminó en una venta cerrada por el bot? Entonces esta es otra charla.
  const ultimoCierre = await ultimaFinalizada(s.conversacion_id);
  const despuesDeVenta = !!ultimoCierre && ultimoCierre !== (await ultimaFinalizada(s.conversacion_id, true));
  const minDesdeVenta = despuesDeVenta && ultimoCierre ? Math.round((Date.now() - Date.parse(ultimoCierre)) / 60_000) : null;
  if (pedidos.length && despuesDeVenta && minDesdeVenta != null && minDesdeVenta * 60_000 < CERRADO_RECIENTE_MS) {
    // Recién compró: lo que escribe ahora ("gracias", "espero", "¿cuándo llega?") es sobre esa compra.
    partes.push(
      `Este cliente ACABA DE COMPRAR (la venta se confirmó hace ${minDesdeVenta < 60 ? `${minDesdeVenta} min` : `${Math.round(minDesdeVenta / 60)} h`}):\n${pedidos.map((p) => p.texto).join("\n")}\n` +
        "Lo que escribe ahora es casi seguro sobre esa compra (agradece, dice que espera, pregunta cuándo llega o por dónde va). Contestá corto y cálido sobre su pedido (estado y cuándo llega) o agradecé. " +
        "NO lo saludes como a un cliente nuevo, NO le presentes el producto ni le preguntes cuántos quiere, salvo que él mismo pida otro pedido. Nunca digas que su pedido no existe.",
    );
  } else if (pedidos.length && despuesDeVenta) {
    partes.push(
      `Compras anteriores de este cliente (ya cerradas, son reales):\n${pedidos.map((p) => p.texto).join("\n")}\n` +
        "Esta es una charla NUEVA: la anterior terminó con la venta confirmada. Atendelo como a cualquier cliente que escribe: si saluda, respondé con el saludo de siempre de la tienda. " +
        "No menciones esos pedidos por tu cuenta; hablá de ellos solo si el cliente pregunta por su pedido (cuándo llega, en qué estado está). Nunca digas que no existen.",
    );
  } else if (pedidos.length) {
    partes.push(
      `Pedidos de este cliente REGISTRADOS en el sistema (son reales y correctos):\n${pedidos.map((p) => p.texto).join("\n")}\n` +
        "Todo pedido que registraste en esta charla está en esta lista, con el mismo número. El carrito queda vacío cuando un pedido se confirma: es lo normal, no significa que algo falló. " +
        "Nunca digas que un pedido no quedó confirmado o registrado, ni ofrezcas armarlo de nuevo. Si el cliente agradece o se despide, despedite. Si pregunta por un pedido, contale su estado.",
    );
  }
  if (s.datos.ubicacion) {
    partes.push(
      s.datos.ubicacion_lugar
        ? `Ubicación que compartió el cliente: ${s.datos.ubicacion}. Según el mapa, ese punto cae en: ${s.datos.ubicacion_lugar}. ` +
            "Esa es la ciudad que vale para el envío. Si el cliente te dijo otra ciudad, avisale con amabilidad que su ubicación cae en la ciudad del mapa y cobrá la tarifa de esa ciudad (si no figura en la tabla de envíos, hacé lo que digan las instrucciones de envío para otras ciudades; si no dicen nada, pasá la charla a una persona). Anotá en la nota del pedido la ciudad del mapa."
        : `Ubicación que compartió el cliente: ${s.datos.ubicacion} (no se pudo saber en qué ciudad cae: seguí con la ciudad que te dijo el cliente).`,
    );
  }
  if (s.paso === "pago" && s.pedido_id) partes.push("Ya hizo un pedido y falta la foto del comprobante de la transferencia: si pregunta, recordale que la mande por acá.");
  return partes.join("\n\n");
}

async function resumenCarrito(s: Sesion): Promise<{ texto: string; total: number; lineas: { p: Producto; cantidad: number }[] }> {
  if (!s.carrito.length) return { texto: "vacío", total: 0, lineas: [] };
  const prods = await productosVendibles(s.empresa_id, { ids: s.carrito.map((l) => l.producto_id) }, 60);
  const lineas = s.carrito.map((l) => ({ p: prods.find((x) => x.id === l.producto_id), cantidad: l.cantidad })).filter((l): l is { p: Producto; cantidad: number } => !!l.p);
  const total = lineas.reduce((a, l) => a + precioDe(l.p) * l.cantidad, 0);
  return { texto: `${lineas.map((l) => `${l.cantidad} × ${l.p.nombre} (${gs(precioDe(l.p))} c/u)`).join("; ")}. Total ${gs(total)}`, total, lineas };
}

/** Los datos de transportadora que mandó el bot, sin vacíos; null si no es encomienda (receta 201). */
function datosEncomienda(v: unknown): Record<string, string> | null {
  if (!v || typeof v !== "object") return null;
  const out: Record<string, string> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    const t = typeof x === "string" ? x.trim().slice(0, 200) : "";
    if (t) out[k] = t;
  }
  return out.transportadora || out.cedula || out.agencia ? out : null;
}
/** Guarda la encomienda en el pedido (mezcla con lo que ya tenía). Sin la receta 201, no hace nada. */
async function guardarEncomienda(pedidoId: string, nuevos: Record<string, string> | null): Promise<void> {
  if (!nuevos) return;
  const { data, error } = await db().from("pedidos_mostrador").select("encomienda").eq("id", pedidoId).maybeSingle();
  if (error) return;
  const previa = ((data as { encomienda?: Record<string, string> | null } | null)?.encomienda) ?? {};
  await db().from("pedidos_mostrador").update({ encomienda: { ...previa, ...nuevos } }).eq("id", pedidoId);
}

// ── Herramientas ─────────────────────────────────────────────────────────────
const obj = (props: Record<string, unknown>, required: string[]) => ({ type: "object" as const, properties: props, required, additionalProperties: false });

export const HERRAMIENTAS: Anthropic.Beta.BetaToolUnion[] = [
  { name: "ver_categorias", description: "Lista las categorías de la tienda (con cuántos productos tiene cada una).", input_schema: obj({}, []), strict: true },
  {
    name: "elegir_categoria",
    description: "El cliente eligió una categoría (o lo que busca pertenece a ella): pasás a ser el vendedor de esa categoría. Devuelve sus productos con precio y stock.",
    input_schema: obj({ categoria: { type: "string", description: "Nombre de la categoría, tal como figura en la lista" } }, ["categoria"]),
    strict: true,
  },
  {
    name: "buscar_productos",
    description: "Busca productos por nombre o descripción en todas las categorías (todas las palabras tienen que aparecer, en cualquier orden). Usala cuando el cliente pide algo puntual: una marca, un modelo, un tamaño.",
    input_schema: obj(
      {
        texto: { type: "string", description: "Palabras a buscar, por ejemplo \"lattafa khamrah\" o \"tester dior\". Vacío para buscar solo por precio." },
        precio_max: { type: "integer", description: "Precio máximo en guaraníes si el cliente dio un presupuesto; 0 si no." },
        orden: { type: "string", enum: ["relevancia", "mas_barato", "mas_caro"], description: "mas_barato / mas_caro ordena por precio en TODO el catálogo (para \"el más barato\", \"el más caro\", \"algo económico\"). Con texto vacío busca en todos los productos." },
      },
      ["texto", "precio_max", "orden"],
    ),
    strict: true,
  },
  {
    name: "enviar_foto",
    description: "Manda al cliente la foto de un producto (solo si tiene_foto es true). El texto va como epígrafe de la foto.",
    input_schema: obj({ producto_id: { type: "string" }, texto: { type: "string" } }, ["producto_id", "texto"]),
    strict: true,
  },
  {
    name: "agregar_al_carrito",
    description: "Pone la cantidad de un producto en el carrito (si ya estaba, reemplaza la cantidad). Cantidad 0 lo saca.",
    input_schema: obj({ producto_id: { type: "string" }, cantidad: { type: "integer", description: "Unidades (0 lo saca del carrito)" } }, ["producto_id", "cantidad"]),
    strict: true,
  },
  { name: "ver_carrito", description: "Muestra el carrito con el total.", input_schema: obj({}, []), strict: true },
  {
    name: "confirmar_pedido",
    description: "Registra el pedido con el carrito, cuando el cliente ya dijo que lo quiere y tenés los datos (si las instrucciones de la tienda no piden cierre directo, mostrale antes el resumen y esperá su sí). Si se paga por transferencia, el pedido queda RESERVADO y recién se confirma cuando llega y se verifica el comprobante.",
    input_schema: obj(
      {
        nombre: { type: "string", description: "Nombre de quien recibe o retira" },
        entrega: { type: "string", enum: ["envio", "retiro"] },
        direccion: { type: "string", description: "Dirección y referencias para el envío. Vacío si retira." },
        forma_pago: { type: "string", enum: ["al_recibir", "transferencia"] },
        nota: { type: "string", description: "Aclaraciones del cliente (horario, talle, color). Vacío si no hay." },
        factura_nombre: { type: "string", description: "Si quiere factura: nombre o razón social para la factura. Vacío si no quiere factura." },
        factura_ruc: { type: "string", description: "Si quiere factura: RUC (con dígito verificador) o CI. Vacío si no quiere factura." },
        pago_total: {
          type: "boolean",
          description: "true si este pedido se paga COMPLETO por transferencia aunque la tienda cobre seña (por ejemplo, envío al interior por encomienda, si las instrucciones de la tienda lo dicen). false en los demás casos.",
        },
        pago_mitad: {
          type: "boolean",
          description: "true SOLO si las instrucciones de la tienda permiten pagar la mitad como segunda opción, el cliente no quiso pagar el total por adelantado y ACEPTÓ transferir el 50% ahora y el resto al recibir. false en los demás casos.",
        },
        encomienda: {
          type: "object",
          description: "SOLO si va por transportadora (encomienda al interior). Si es nuestro delivery o retiro, mandá todo vacío.",
          properties: {
            transportadora: { type: "string", description: "Ej. TSI, Nasa Golondrina. Vacío si no es encomienda." },
            ciudad: { type: "string", description: "Ciudad de destino." },
            nombre_completo: { type: "string", description: "Nombre y apellido de quien retira (como en la cédula)." },
            cedula: { type: "string", description: "Número de cédula de quien retira." },
            retiro: { type: "string", enum: ["agencia", "puerta", ""], description: "agencia = retira en la agencia; puerta = se lo llevan a la casa. Vacío si no se sabe." },
            agencia: { type: "string", description: "Agencia elegida con su dirección (ej. \"TSI Caazapá · Ruta PY 08 Dr. Blas Garay\"). Vacío si es a domicilio o no se sabe." },
          },
          required: ["transportadora", "ciudad", "nombre_completo", "cedula", "retiro", "agencia"],
          additionalProperties: false,
        },
      },
      ["nombre", "entrega", "direccion", "forma_pago", "nota", "factura_nombre", "factura_ruc", "pago_total", "pago_mitad", "encomienda"],
    ),
    strict: true,
  },
  {
    name: "agencia_tsi_cercana",
    description:
      "Para clientes FUERA de la zona de delivery que van por encomienda con TSI: busca la agencia TSI más cercana (por la ubicación que mandó o por el nombre de su ciudad), con dirección, horario, WhatsApp y link del mapa, y si TSI entrega en la puerta en su localidad.",
    input_schema: obj({ ciudad: { type: "string", description: "Ciudad o localidad del cliente. Vacío si mandó la ubicación." } }, ["ciudad"]),
    strict: true,
  },
  {
    name: "completar_entrega",
    description:
      "El cliente YA tiene un pedido registrado (pagado o esperando el pago) y recién ahora manda lo que faltaba para la entrega: su ubicación/dirección, el nombre de quien recibe o la ciudad y el costo del envío. Lo anota en ese pedido (no crea otro). Dejá vacío lo que no mandó.",
    input_schema: obj(
      {
        nombre: { type: "string", description: "Nombre de quien recibe. Vacío si no lo dio." },
        direccion: { type: "string", description: "Dirección y referencias. Vacío si solo mandó la ubicación de WhatsApp o no la dio." },
        nota: { type: "string", description: "Ciudad y costo del envío (ej. \"Ciudad según mapa: Luque. Envío Gs 30.000\"). Vacío si no cambia." },
        encomienda: {
          type: "object",
          description: "SOLO si va por transportadora: lo que el cliente mandó ahora (cédula, nombre completo, agencia…). Dejá vacío lo que no cambia.",
          properties: {
            transportadora: { type: "string", description: "Ej. TSI, Nasa Golondrina. Vacío si no es encomienda." },
            ciudad: { type: "string", description: "Ciudad de destino." },
            nombre_completo: { type: "string", description: "Nombre y apellido de quien retira (como en la cédula)." },
            cedula: { type: "string", description: "Número de cédula de quien retira." },
            retiro: { type: "string", enum: ["agencia", "puerta", ""], description: "agencia = retira en la agencia; puerta = se lo llevan a la casa. Vacío si no se sabe." },
            agencia: { type: "string", description: "Agencia elegida con su dirección (ej. \"TSI Caazapá · Ruta PY 08 Dr. Blas Garay\"). Vacío si es a domicilio o no se sabe." },
          },
          required: ["transportadora", "ciudad", "nombre_completo", "cedula", "retiro", "agencia"],
          additionalProperties: false,
        },
      },
      ["nombre", "direccion", "nota", "encomienda"],
    ),
    strict: true,
  },
  {
    name: "pagar_mitad",
    description:
      "El cliente YA tiene un pedido registrado esperando el pago y no quiere transferir el total: si las instrucciones de la tienda lo permiten y ACEPTÓ la segunda opción, el pedido pasa a pagarse 50% ahora y el resto al recibir. Devuelve cuánto transferir.",
    input_schema: obj({}, []),
    strict: true,
  },
  {
    name: "pasar_a_humano",
    description: "Pasa la conversación a una persona del equipo. Después de esto no respondés más en este chat.",
    input_schema: obj({ motivo: { type: "string" } }, ["motivo"]),
    strict: true,
  },
];

/** envios: mensajes que el bot ya mandó en este turno (texto antes de las herramientas, fotos). */
/** Texto para comparar: sin tildes, sin mayúsculas y sin signos ("Remeras!" = "remeras"). */
const plano = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

/** Distancia de edición (para "remra" ≈ "remeras"). */
function distancia(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

/** La categoría que quiso decir: exacta, contenida, singular/plural o con un error de tipeo chico. */
export function buscarCategoria<T extends { nombre: string }>(categorias: T[], texto: string): T | null {
  const q = plano(texto);
  if (!q) return null;
  const sinS = (t: string) => t.replace(/(es|s)$/, "");
  return (
    categorias.find((c) => plano(c.nombre) === q) ??
    categorias.find((c) => sinS(plano(c.nombre)) === sinS(q)) ??
    categorias.find((c) => plano(c.nombre).includes(q) || q.includes(plano(c.nombre))) ??
    categorias
      .map((c) => ({ c, d: distancia(sinS(plano(c.nombre)), sinS(q)) }))
      .filter((x) => x.d <= Math.max(1, Math.floor(sinS(plano(x.c.nombre)).length / 4)))
      .sort((a, b) => a.d - b.d)[0]?.c ??
    null
  );
}

type Ctx = { conv: Conv; cfg: ConfigBot; s: Sesion; categorias: Categoria[]; fin: boolean; envios: number; ventaCerrada?: string | null; herramientas?: string[] };

async function ejecutar(ctx: Ctx, nombre: string, input: Record<string, unknown>): Promise<unknown> {
  const { conv, cfg, s, categorias } = ctx;
  const str = (k: string) => (typeof input[k] === "string" ? (input[k] as string).trim() : "");
  switch (nombre) {
    case "ver_categorias": {
      const cuentas = await contarPorCategoria(s.empresa_id, categorias.map((c) => c.id));
      return categorias.map((c) => ({ categoria: c.nombre, productos: cuentas.get(c.id) ?? 0 }));
    }
    case "elegir_categoria": {
      const cat = buscarCategoria(categorias, str("categoria"));
      if (!cat) return { error: `No existe esa categoría. Las categorías son: ${categorias.map((c) => c.nombre).join(", ")}` };
      s.categoria_id = cat.id;
      const prods = (await productosVendibles(s.empresa_id, { categorias: [cat.id] })).filter(conStock);
      const total = prods.length < MAX_POR_CATEGORIA ? prods.length : (await contarPorCategoria(s.empresa_id, [cat.id])).get(cat.id) ?? prods.length;
      return {
        ahora_sos: `el vendedor de ${cat.nombre}`,
        instrucciones: cat.bot_instrucciones?.trim() || null,
        productos: prods.map(vistaProducto),
        ...(prods.length ? {} : { aviso: "Esta categoría no tiene productos con stock ahora." }),
        ...(total > prods.length
          ? {
              aviso: `Esta categoría tiene ${total} productos y acá ves solo ${prods.length} de muestra: no le digas al cliente que no hay algo sin buscarlo. Preguntale qué busca (marca, modelo, para quién, presupuesto) y usá buscar_productos.`,
            }
          : {}),
      };
    }
    case "buscar_productos": {
      const precioMax = Math.max(0, Math.floor(Number(input.precio_max) || 0));
      const orden = str("orden") === "mas_barato" ? "precio_asc" : str("orden") === "mas_caro" ? "precio_desc" : undefined;
      if (!str("texto") && !precioMax && !orden) return { error: "Decime qué buscar (palabras, un precio máximo o un orden por precio)." };
      const prods = await productosVendibles(s.empresa_id, { categorias: categorias.map((c) => c.id), texto: str("texto"), precioMax, orden }, orden ? 8 : 15);
      const lista = prods.map((p) => ({ ...vistaProducto(p), categoria: categorias.find((c) => c.id === p.categoria_principal_id)?.nombre ?? null }));
      if (!lista.length) return { resultado: "No hay productos con ese nombre." };
      return orden
        ? { productos: lista, nota: `Ordenados por precio (${orden === "precio_asc" ? "de menor a mayor" : "de mayor a menor"}) sobre todo lo que coincide en el catálogo: el primero es seguro el ${orden === "precio_asc" ? "más barato" : "más caro"}. Decilo con seguridad, sin aclarar que podría haber otro.` }
        : lista;
    }
    case "enviar_foto": {
      const [p] = await productosVendibles(s.empresa_id, { ids: [str("producto_id")] }, 1);
      if (!p || !/^https?:\/\//i.test(p.imagen_url ?? "")) return { error: "Ese producto no tiene foto." };
      await enviar(conv, str("texto") || p.nombre, { url: p.imagen_url!, nombre: `${p.nombre}.jpg` });
      ctx.envios += 1;
      return { ok: true, nota: "La foto ya se mandó con ese texto: no repitas el texto." };
    }
    case "agregar_al_carrito": {
      const id = str("producto_id");
      const cant = Math.max(0, Math.floor(Number(input.cantidad) || 0));
      const [p] = await productosVendibles(s.empresa_id, { ids: [id] }, 1);
      if (!p) return { error: "Ese producto no existe o ya no está a la venta." };
      const tope = disponible(p);
      if (tope !== null && cant > tope) return { error: `De ${p.nombre} quedan ${tope}.` };
      s.carrito = s.carrito.filter((l) => l.producto_id !== id);
      if (cant > 0) s.carrito.push({ producto_id: id, cantidad: cant });
      return { carrito: (await resumenCarrito(s)).texto };
    }
    case "ver_carrito":
      return { carrito: (await resumenCarrito(s)).texto };
    case "confirmar_pedido": {
      if (!s.carrito.length) return { error: "El carrito está vacío." };
      const entrega = str("entrega");
      const pago = str("forma_pago");
      if (entrega === "envio" && !cfg.envio_activo) return { error: "La tienda no hace envíos: solo retiro." };
      if (entrega === "retiro" && !cfg.retiro_activo) return { error: "La tienda no tiene retiro: solo envío." };
      if (pago === "transferencia" && !cfg.pago_transferencia) return { error: "La tienda no acepta transferencia." };
      if (pago === "al_recibir" && !cfg.pago_al_recibir) return { error: "La tienda no cobra al recibir: solo transferencia." };
      // Freno contra duplicados: si este chat ya tiene un pedido por preparar con los mismos productos y
      // cantidades (de las últimas 6 h), es el mismo pedido confirmado otra vez (ej. una respuesta que
      // falló y el cliente repitió "confirmar"): no se crea otro.
      const previo = await pedidoIgualReciente(conv.id, s.carrito);
      if (previo) {
        s.pedido_id = previo.id;
        s.carrito = [];
        return {
          pedido: previo.etiqueta,
          total: gs(previo.total),
          ya_existia: true,
          siguiente: "Este pedido YA estaba registrado (no se creó otro). Confirmale al cliente ese número, sin decir que se creó de nuevo.",
        };
      }
      const { data, error } = await db().rpc("pedido_whatsapp_crear", {
        p_empresa: s.empresa_id,
        p: {
          conversacion_id: conv.id, telefono: conv.contacto?.telefono ?? null, nombre: str("nombre"), entrega,
          direccion: entrega === "envio" ? [str("direccion"), s.datos.ubicacion && s.datos.ubicacion_lugar ? `Ubicación en el mapa: ${s.datos.ubicacion_lugar}` : ""].filter(Boolean).join(" · ") : null, ubicacion: entrega === "envio" ? s.datos.ubicacion ?? null : null,
          forma_pago: pago, items: s.carrito,
          // La factura va en la nota, bien visible para quien cobra en la caja.
          nota: [str("factura_nombre") || str("factura_ruc") ? `🧾 FACTURA a nombre de ${str("factura_nombre") || "(sin nombre)"} · RUC/CI ${str("factura_ruc") || "(sin dato)"}` : "", str("nota")].filter(Boolean).join(" · "),
        },
      });
      if (error || !data) return { error: error?.message ?? "No se pudo crear el pedido." };
      const ped = data as Pedido;
      s.pedido_id = ped.id;
      await guardarEncomienda(ped.id, datosEncomienda(input.encomienda));
      s.carrito = [];
      s.paso = pago === "transferencia" ? "pago" : "charla";
      // La venta se cierra recién con el comprobante confirmado y la ubicación (estadoCierre): un pedido
      // que paga al recibir queda abierto hasta que la tienda apruebe el pago.
      if (pago !== "transferencia") ctx.ventaCerrada = ped.etiqueta;
      // Pedido que se paga completo (ej. encomienda al interior): la verificación del comprobante (181)
      // espera el total, no la seña.
      const total = input.pago_total === true && pago === "transferencia";
      // Segunda opción de pago: la mitad ahora y el resto al recibir (la verificación espera el 50%).
      const mitad = !total && input.pago_mitad === true && pago === "transferencia";
      const pct = total ? 100 : mitad ? 50 : senaPct(cfg);
      if (pct !== senaPct(cfg)) {
        const { error: e } = await db().from("pedidos_mostrador").update({ sena_pct: pct }).eq("id", ped.id);
        if (e) console.error("[bot-vendedor] sena_pct", e.message);
      }
      const sena = Math.ceil((Number(ped.total) * pct) / 100);
      const sinUbicacion = entrega === "envio" && !datosEncomienda(input.encomienda) && !s.datos.ubicacion;
      return {
        pedido: ped.etiqueta,
        total: gs(Number(ped.total)),
        ...(sinUbicacion ? { falta_ubicacion: "Todavía no tenemos su ubicación del mapa: pedile que la comparta desde WhatsApp (📎 → Ubicación) o que mande el link de Google Maps. Sin ubicación la venta no se cierra ni sale con el delivery." } : {}),
        siguiente: pago === "transferencia"
          ? (pct < 100
            ? `Pedile que transfiera ${gs(sena)} (${pct}% del total) y que mande la foto del comprobante por este chat. El resto, ${gs(Number(ped.total) - sena)}, lo paga al recibir. Datos para transferir:\n${textoCuentas(cfg.cuentas)}`
            : `Pasale los datos para transferir el total y pedile la foto del comprobante por este chat:\n${textoCuentas(cfg.cuentas)}`) +
            `\nIMPORTANTE: el pedido ${ped.etiqueta} todavía NO está confirmado. Decile que quedó RESERVADO con ese número y que se confirma apenas nos llegue el comprobante. No digas "pedido confirmado" ni uses 🎉 todavía. El plazo de entrega se cuenta desde que paga.`
          : "Confirmale el pedido con su número y contale que lo preparamos y le avisamos por acá.",
      };
    }
    case "agencia_tsi_cercana": {
      // Si nombra una ciudad que no es la de la ubicación guardada, la ubicación es vieja: antes se
      // buscaba por ella y a Loma Plata (Chaco) le salían las agencias de Limpio (P-0058, 29/12).
      const ciudad = str("ciudad");
      const lugar = plano(s.datos.ubicacion_lugar ?? "");
      const vieja = !!ciudad && !!lugar && !lugar.includes(plano(ciudad).split(" ")[0]);
      const u = vieja ? null : s.datos.ubicacion?.match(/(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/);
      return agenciasTSI(u ? [Number(u[1]), Number(u[2])] : null, ciudad || null);
    }
    case "completar_entrega": {
      // El último pedido de esta charla que todavía no salió a reparto.
      const fin = await ultimaFinalizada(conv.id, true);
      let q = db().from("pedidos_mostrador").select("id, numero, nota, direccion").eq("conversacion_id", conv.id).eq("origen", "whatsapp")
        .in("estado", ["whatsapp", "en_caja"]).order("creado_at", { ascending: false }).limit(1);
      if (fin) q = q.gt("creado_at", fin);
      let { data: ult } = await q;
      // La venta ya se cerró (pagó) y la ubicación o los datos llegan después: el pedido es de la charla
      // anterior. Se toma el último de los últimos 3 días que todavía no salió (pasó: Dario P-0025, 24/12).
      if (!ult?.length && fin) {
        ({ data: ult } = await db().from("pedidos_mostrador").select("id, numero, nota, direccion").eq("conversacion_id", conv.id).eq("origen", "whatsapp")
          .in("estado", ["whatsapp", "en_caja"]).gte("creado_at", new Date(Date.now() - 3 * 86_400_000).toISOString())
          .order("creado_at", { ascending: false }).limit(1));
      }
      const p = ((ult ?? []) as { id: string; numero: number; nota: string | null; direccion: string | null }[])[0];
      if (!p) return { error: "No hay un pedido vigente para completar (si el último está ANULADO, ya no existe). Armá un pedido NUEVO: agregá los productos al carrito, pedí lo que falte para la entrega y registralo con confirmar_pedido. No lo pases a una persona por esto." };
      const cambios: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (str("nombre")) cambios.cliente_nombre = str("nombre").slice(0, 120);
      const dir = [str("direccion"), s.datos.ubicacion && s.datos.ubicacion_lugar ? `Ubicación en el mapa: ${s.datos.ubicacion_lugar}` : ""].filter(Boolean).join(" · ");
      if (dir) cambios.direccion = dir.slice(0, 500);
      if (s.datos.ubicacion) cambios.ubicacion = s.datos.ubicacion.slice(0, 200);
      if (str("nota")) cambios.nota = [str("nota"), (p.nota ?? "").replace(/^Falta la ubicación[^·]*·?\s*/i, "").replace(/⚠️?\s*PENDIENTE DE UBICACI[ÓO]N:[^.]*\.\s*/i, "")].filter(Boolean).join(" · ").slice(0, 500);
      const enc = datosEncomienda(input.encomienda);
      if (enc) await guardarEncomienda(p.id, enc);
      if (Object.keys(cambios).length === 1 && !enc) return { error: "No mandó nada nuevo para anotar." };
      const { error: e } = Object.keys(cambios).length > 1 ? await db().from("pedidos_mostrador").update(cambios).eq("id", p.id) : { error: null };
      if (e) return { error: "No se pudo anotar en el pedido." };
      return { pedido: `P-${String(p.numero).padStart(4, "0")}`, siguiente: "Listo, quedó anotado en el pedido. Confirmale corto que ya tenemos todo y cuándo se lo llevamos." };
    }
    case "pagar_mitad": {
      if (!s.pedido_id) return { error: "No hay un pedido esperando el pago en esta charla." };
      const { data: ped } = await db().from("pedidos_mostrador").select("id, numero, total, estado, forma_pago, pago_estado")
        .eq("id", s.pedido_id).maybeSingle();
      const p = ped as { id: string; numero: number; total: number; estado: string; forma_pago: string | null; pago_estado: string | null } | null;
      if (!p || p.estado !== "whatsapp" || p.forma_pago !== "transferencia") return { error: "Ese pedido ya no está esperando una transferencia." };
      if (p.pago_estado === "comprobante") return { error: "Ese pedido ya tiene el comprobante: no se cambia." };
      const { error: e } = await db().from("pedidos_mostrador").update({ sena_pct: 50 }).eq("id", p.id);
      if (e) return { error: "No se pudo cambiar el pago." };
      const total = Number(p.total);
      const ahora = Math.ceil(total / 2);
      const etiqueta = `P-${String(p.numero).padStart(4, "0")}`;
      return {
        pedido: etiqueta,
        siguiente: `Listo: ${etiqueta} se paga ${gs(ahora)} ahora (50%) y ${gs(total - ahora)} al recibir, más el envío. Pasale los datos para transferir y pedile la foto del comprobante:\n${textoCuentas(cfg.cuentas)}`,
      };
    }
    case "pasar_a_humano": {
      ctx.fin = true;
      // El motivo queda como nota interna en el chat (antes se perdía y no se sabía por qué lo pasó).
      const motivo = str("motivo").slice(0, 500);
      if (motivo) {
        await db().from("chat_mensajes").insert({
          empresa_id: conv.empresa_id, conversacion_id: conv.id, from_me: true, tipo: "nota", estado_entrega: "enviado",
          contenido: `🤖 El bot lo pasó a una persona: ${motivo}`,
        }).then(({ error }) => { if (error) console.error("[bot-vendedor] nota de pase", error.message); });
      }
      // Si ya le dijo con sus palabras que lo pasa con alguien, no se repite el aviso de fábrica.
      await pasarAHumano(conv, s, ctx.envios > 0 ? null : "Listo, te paso con una persona del equipo. En breve te responden por acá. 🙌");
      return { ok: true };
    }
    default:
      return { error: "Herramienta desconocida" };
  }
}

/** Un pedido por preparar de este chat, de las últimas 6 h, con exactamente los mismos productos y cantidades. */
async function pedidoIgualReciente(convId: string, carrito: Linea[]): Promise<{ id: string; etiqueta: string; total: number } | null> {
  const { data } = await db()
    .from("pedidos_mostrador")
    .select("id, numero, total, items:pedido_mostrador_items(producto_id, cantidad)")
    .eq("conversacion_id", convId)
    .eq("origen", "whatsapp")
    .eq("estado", "whatsapp")
    .gte("creado_at", new Date(Date.now() - 6 * 3_600_000).toISOString())
    .order("creado_at", { ascending: false })
    .limit(5);
  const clave = (l: { producto_id: string | null; cantidad: number }[]) =>
    l.map((x) => `${x.producto_id}:${Number(x.cantidad)}`).sort().join("|");
  const buscada = clave(carrito);
  const igual = ((data ?? []) as { id: string; numero: number; total: number; items: { producto_id: string | null; cantidad: number }[] }[])
    .find((p) => clave(p.items ?? []) === buscada);
  return igual ? { id: igual.id, etiqueta: `P-${String(igual.numero).padStart(4, "0")}`, total: Number(igual.total) } : null;
}

/** ¿La respuesta dice que un pedido no se registró o que hay que armarlo de nuevo? */
function desdiceUnPedido(t: string): boolean {
  const x = t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[*_]/g, "");
  // "Quedó reservado, todavía no está confirmado hasta que llegue la seña" es lo correcto, no desdecirse.
  if (/reservad/.test(x)) return false;
  return /no (quedo|fue|se|esta) (confirmad|registrad|guardad|creado)|no se registro|no quedo (confirmad|registrad)|corregir un error|armar(lo|la)? de nuevo|armalo de nuevo/.test(x);
}

const senaPct = (cfg: ConfigBot) => Math.min(100, Math.max(1, Math.round(Number(cfg.sena_pct) || 100)));
/** Lo que se transfiere al pedir: el total o la seña (igual que la receta 181: hacia arriba). */
const montoSena = (cfg: ConfigBot, total: number) => Math.ceil((total * senaPct(cfg)) / 100);

function textoCuentas(todas: Cuenta[]): string {
  const cuentas = todas.filter((c) => !c.solo_verificar);
  if (!cuentas.length) return "(No hay cuentas cargadas: decile que en breve le pasamos los datos y llamá a pasar_a_humano.)";
  return cuentas
    .map((c) => c.texto?.trim() || [c.banco, c.titular && `Titular: ${c.titular}`, c.cuenta && `Cuenta: ${c.cuenta}`, c.documento && `CI/RUC: ${c.documento}`, c.alias && `Alias: ${c.alias}`].filter(Boolean).join("\n"))
    .join("\n\n");
}

// ── "Escribiendo…" ───────────────────────────────────────────────────────────
/**
 * Muestra "escribiendo…" en el chat del cliente mientras el bot piensa. WhatsApp lo apaga solo a los
 * pocos segundos, así que se repite cada 8 s; al mandar el mensaje se apaga igual.
 */
function mostrarEscribiendo(conv: Conv): () => void {
  if (!conv.canal) return () => {};
  const c = conectorPara(conv.canal.proveedor);
  if (!c.escribiendo) return () => {};
  const d = destinoDe(conv);
  void c.escribiendo(d, true);
  const reloj = setInterval(() => void c.escribiendo!(d, true), 8000);
  return () => clearInterval(reloj);
}

// ── Claude ───────────────────────────────────────────────────────────────────
let cliente: Anthropic | null = null;

async function conversar(ctx: Ctx, mensajes: Anthropic.Beta.BetaMessageParam[]): Promise<string | null> {
  cliente ??= new Anthropic({ timeout: 60_000, maxRetries: 2 });
  // Las instrucciones (incluido el estado: categoría, carrito, pedidos) se arman UNA vez por respuesta.
  // Si cambian entre una vuelta de herramientas y la siguiente, la API rechaza el pensamiento de la
  // vuelta anterior ("block is bound to a different conversation") y el bot se queda callado. Lo que
  // cambia durante la respuesta (carrito, pedido creado) ya le llega por el resultado de la herramienta.
  const system: Anthropic.Beta.BetaTextBlockParam[] = [
    { type: "text", text: sistemaFijo(ctx.cfg, ctx.categorias), cache_control: { type: "ephemeral" } },
    { type: "text", text: await sistemaEstado(ctx.s, ctx.categorias) },
  ];
  const conversacion = [...mensajes];
  for (let vuelta = 0; vuelta < VUELTAS_HERRAMIENTAS; vuelta++) {
    const r = await cliente.beta.messages.create({
      model: MODELO,
      max_tokens: 4000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low" },
      system,
      // La de TSI solo para las tiendas que la nombran en sus instrucciones (las que despachan por TSI).
      tools: HERRAMIENTAS.filter((t) => !("name" in t) || t.name !== "agencia_tsi_cercana" || /\bTSI\b/.test(ctx.cfg.instrucciones ?? "")),
      messages: conversacion,
    });
    if (r.stop_reason === "refusal") return null;
    const usos = r.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
    const texto = r.content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text").map((b) => b.text).join("\n").trim();
    if (!usos.length || r.stop_reason !== "tool_use") return texto || null;
    // Lo que dijo antes de usar las herramientas sale ya (ej. "Dame un segundo que me fijo").
    if (texto) {
      await enviar(ctx.conv, texto);
      ctx.envios += 1;
    }
    conversacion.push({ role: "assistant", content: r.content });
    const resultados: Anthropic.Beta.BetaToolResultBlockParam[] = [];
    for (const u of usos) {
      let res: unknown;
      try {
        (ctx.herramientas ??= []).push(u.name);
        res = await ejecutar(ctx, u.name, (u.input ?? {}) as Record<string, unknown>);
      } catch (e) {
        res = { error: (e as Error).message };
      }
      resultados.push({ type: "tool_result", tool_use_id: u.id, content: JSON.stringify(res), ...(res && typeof res === "object" && "error" in res ? { is_error: true } : {}) });
    }
    conversacion.push({ role: "user", content: resultados });
    await guardarSesion(ctx.s);
    if (ctx.fin) return null;
  }
  return null;
}

// ── Comprobante de transferencia ─────────────────────────────────────────────
type Verificacion = {
  ok: boolean; legible: boolean; monto: boolean; fecha: boolean; destino: boolean; referencia: boolean; repetida: boolean;
  monto_leido: number | null; monto_esperado?: number | null; sena_pct?: number | null; motivos: string[];
};

const fechaCorta = (f: string | null | undefined) => {
  const m = (f ?? "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : null;
};

/**
 * Lo que el bot le contesta al cliente sobre su comprobante, siempre con el mismo formato:
 * confirmado, ilegible, o "no lo pudimos confirmar" con un punto por cada cosa que no coincide.
 */
function mensajeComprobante(etiqueta: string, v: Verificacion | null, l: { es_comprobante?: boolean; fecha?: string | null } | null, cuentas: Cuenta[]): string {
  if (v?.ok) {
    return `✅ ¡Pedido *${etiqueta}* confirmado! Verificamos tu transferencia de *${gs(Number(v.monto_leido))}*. Ya lo estamos preparando y te avisamos por acá cuando sale. 🎉`;
  }
  if (!v || !v.legible || l?.es_comprobante === false) {
    return [
      `Recibimos la imagen para el pedido *${etiqueta}*, pero no pudimos leer el comprobante. 🙏`,
      "",
      "¿Nos mandás una captura más clara, donde se vean el *monto*, la *fecha*, la *cuenta de destino* y el *número de operación*?",
    ].join("\n");
  }
  const cuenta = cuentas[0];
  const nuestra = cuenta ? [cuenta.banco, cuenta.titular].filter(Boolean).join(" · ") : "";
  const puntos: string[] = [];
  if (!v.monto) {
    const que = v.sena_pct && v.sena_pct < 100 ? `la seña es ${gs(Number(v.monto_esperado))}` : `el total es ${gs(Number(v.monto_esperado))}`;
    puntos.push(v.monto_leido != null ? `• *Monto:* el comprobante dice ${gs(Number(v.monto_leido))} y ${que}.` : `• *Monto:* no se lee el monto; ${que}.`);
  }
  if (!v.fecha) puntos.push(fechaCorta(l?.fecha) ? `• *Fecha:* el comprobante es del ${fechaCorta(l?.fecha)}.` : "• *Fecha:* no se lee la fecha de la transferencia.");
  if (!v.destino) puntos.push(`• *Cuenta:* la transferencia no figura a nuestra cuenta${nuestra ? ` (${nuestra})` : ""}.`);
  // Receta 202: sin número de operación alcanza (SIPAP no lo muestra); solo se marca si está repetido.
  if (v.repetida) puntos.push("• *Comprobante:* ese comprobante ya se usó en otro pedido.");
  return [
    `Recibimos tu comprobante para el pedido *${etiqueta}* 🙏 pero todavía no lo pudimos confirmar:`,
    "",
    ...puntos,
    "",
    "Si te equivocaste de comprobante, mandanos el correcto por acá. Si está todo bien, quedate tranquilo/a: alguien del equipo lo revisa y te escribe.",
  ].join("\n");
}

async function tomarComprobante(conv: Conv, s: Sesion, e: EntranteVendedor): Promise<void> {
  const mime = (e.media_mime ?? "").split(";")[0].trim().toLowerCase();
  let lectura: unknown = null;
  if (lectorConfigurado() && e.media_path) {
    const { data } = await db().storage.from(CHAT_BUCKET).download(e.media_path);
    if (data) lectura = await leerComprobante(Buffer.from(await data.arrayBuffer()), mime).catch(() => null);
  }
  const { data, error } = await db().rpc("pedido_whatsapp_comprobante", { p_empresa: conv.empresa_id, p_id: s.pedido_id, p_path: e.media_path, p_mime: mime, p_lectura: lectura });
  if (error || !data) {
    console.error("[bot-vendedor] comprobante", error?.message);
    return;
  }
  const ped = data as Pedido;
  const l = lectura as { es_comprobante?: boolean; fecha?: string | null } | null;
  // Recetas 181 y 202: la base compara monto, fecha y cuenta de destino, y que el comprobante no esté repetido.
  const v = (data as { verificacion?: Verificacion }).verificacion ?? null;
  // Si no se pudo confirmar, sigue esperando el comprobante: el próximo que mande se vuelve a verificar.
  s.paso = v && !v.ok ? "pago" : "charla";
  await guardarSesion(s);
  const { data: cfgCuentas } = await db().from("bot_vendedor_config").select("cuentas").eq("empresa_id", conv.empresa_id).maybeSingle();
  const aviso = mensajeComprobante(ped.etiqueta, v, l, ((cfgCuentas as { cuentas?: Cuenta[] } | null)?.cuentas ?? []) as Cuenta[]);
  await enviar(conv, aviso);
  // Comprobante que no se pudo verificar solo: aviso al equipo para que lo revise (no si la foto no era un comprobante).
  if (v && !v.ok && v.legible && l?.es_comprobante !== false) await avisarRevision(conv, ped.etiqueta, v);
  // Pago listo: se cierra solo si ya está la ubicación (delivery); si falta, se la pide y el chat sigue abierto.
  const cierre = v?.ok ? await estadoCierre(conv.id, ped.id) : null;
  if (cierre && !cierre.falta) await cerrarPorVenta(conv, ped.etiqueta, "pago verificado");
  else {
    if (cierre?.falta === "ubicacion") await enviar(conv, PEDIR_UBICACION);
    await segmentar(conv, s);
  }
}

/** Si el último mensaje del cliente llegó hace menos de RAFAGA_MS (5 s), espera a que termine de escribir (hasta 3 veces). */
const RAFAGA_MS = 5_000;
async function esperarRafaga(convId: string): Promise<void> {
  for (let i = 0; i < 3; i++) {
    const { data } = await db().from("chat_mensajes").select("created_at").eq("conversacion_id", convId).eq("from_me", false)
      .order("created_at", { ascending: false }).limit(1);
    const t = (data?.[0] as { created_at: string } | undefined)?.created_at;
    const faltan = t ? RAFAGA_MS - (Date.now() - Date.parse(t)) : 0;
    if (faltan <= 0) return;
    await new Promise((r) => setTimeout(r, Math.min(faltan, RAFAGA_MS)));
  }
}

/** El último mensaje del cliente en el chat. */
async function ultimoEntranteId(convId: string): Promise<string | null> {
  const { data } = await db().from("chat_mensajes").select("id").eq("conversacion_id", convId).eq("from_me", false)
    .not("tipo", "in", "(nota,sistema,reaccion)").order("created_at", { ascending: false }).limit(1);
  return (data?.[0] as { id: string } | undefined)?.id ?? null;
}

/** ¿Entró un mensaje del cliente después de `ultimo` (el último que vio el bot)? */
async function entranteNuevo(convId: string, ultimo: string | null): Promise<boolean> {
  const id = await ultimoEntranteId(convId);
  return !!id && id !== ultimo;
}

// ── Embudo del CRM (receta 199) ──────────────────────────────────────────────
/** Las etapas que maneja el bot (por código). Sin ellas en crm_etapas, el bot no toca el CRM. */
const ETAPAS_BOT = ["BIENVENIDA", "NEGOCIANDO", "DATOS_ENTREGA", "FALTA_COMPROBANTE", "CERRADO"] as const;
type EtapaBot = (typeof ETAPAS_BOT)[number];
/** Después de comprar, lo que escriba en estas horas (gracias, cuándo llega) no abre un prospecto nuevo. */
const CERRADO_RECIENTE_MS = 12 * 3_600_000;

/**
 * En qué etapa del embudo está la charla actual (desde el último Finalizar):
 *   pedido pagado → CERRADO · pedido sin comprobante → FALTA_COMPROBANTE · eligió algo → DATOS_ENTREGA
 *   · escribió después del saludo → NEGOCIANDO · si no → BIENVENIDA.
 */
async function segmentar(conv: Conv, s: Sesion): Promise<void> {
  try {
    const fin = await ultimaFinalizada(conv.id);
    const desde = fin ?? new Date(Date.now() - 30 * 86_400_000).toISOString();
    const { data: peds } = await db()
      .from("pedidos_mostrador")
      .select("numero, total, forma_pago, pago_estado, comprobante_lectura, items:pedido_mostrador_items(cantidad, producto_nombre)")
      .eq("conversacion_id", conv.id).eq("origen", "whatsapp").neq("estado", "anulado").gte("creado_at", desde)
      .order("creado_at", { ascending: false }).limit(1);
    type P = { numero: number; total: number; forma_pago: string | null; pago_estado: string | null; comprobante_lectura: { verificacion?: { ok?: boolean } } | null; items: { cantidad: number; producto_nombre: string }[] };
    const ped = ((peds ?? []) as P[])[0];
    const detalle = (items: { cantidad: number; nombre: string }[]) => items.map((i) => `${Number(i.cantidad)} × ${i.nombre}`).join(", ").slice(0, 200) || null;
    if (ped) {
      const pagado = ped.forma_pago !== "transferencia" || (ped.pago_estado === "comprobante" && !!ped.comprobante_lectura?.verificacion?.ok);
      await moverEnEmbudo(conv, pagado ? "CERRADO" : "FALTA_COMPROBANTE", Number(ped.total),
        detalle((ped.items ?? []).map((i) => ({ cantidad: i.cantidad, nombre: i.producto_nombre }))), null);
      return;
    }
    if (s.carrito.length) {
      const r = await resumenCarrito(s);
      await moverEnEmbudo(conv, "DATOS_ENTREGA", r.total, detalle(r.lineas.map((l) => ({ cantidad: l.cantidad, nombre: l.p.nombre }))), null);
      return;
    }
    const { count } = await db().from("chat_mensajes").select("id", { count: "exact", head: true })
      .eq("conversacion_id", conv.id).eq("from_me", false).gte("created_at", desde);
    await moverEnEmbudo(conv, (count ?? 0) <= 1 ? "BIENVENIDA" : "NEGOCIANDO", null, null, null);
  } catch (e) {
    console.error("[bot-vendedor] embudo", (e as Error).message);
  }
}

/** Crea o mueve el prospecto del contacto (uno vivo por contacto; después de una compra, uno nuevo). Nunca tira. */
async function moverEnEmbudo(conv: Conv, etapa: EtapaBot, valor: number | null, servicio: string | null, motivo: string | null): Promise<void> {
  try {
    const { data: etapas } = await db().from("crm_etapas").select("codigo, nombre").eq("empresa_id", conv.empresa_id).eq("activo", true).in("codigo", [...ETAPAS_BOT]);
    const nombres = new Map(((etapas ?? []) as { codigo: string; nombre: string }[]).map((e) => [e.codigo, e.nombre]));
    if (!nombres.has(etapa)) return;
    const { data: cv } = await db().from("chat_conversaciones")
      .select("contacto_id, contacto:chat_contactos!contacto_id(nombre, telefono, prospecto_id)").eq("id", conv.id).maybeSingle();
    const c = cv as unknown as { contacto_id: string; contacto: { nombre: string | null; telefono: string | null; prospecto_id: string | null } | null } | null;
    if (!c) return;
    type Pros = { id: string; etapa: string; etapa_desde: string; valor_estimado: number; servicio: string | null };
    let pros: Pros | null = null;
    if (c.contacto?.prospecto_id) {
      const { data } = await db().from("crm_prospectos").select("id, etapa, etapa_desde, valor_estimado, servicio").eq("id", c.contacto.prospecto_id).maybeSingle();
      pros = data as Pros | null;
    }
    if (pros?.etapa === "CERRADO" && etapa !== "CERRADO") {
      if (Date.now() - Date.parse(pros.etapa_desde) < CERRADO_RECIENTE_MS) return;
      pros = null; // volvió a comprar: prospecto nuevo
    }
    const ahora = new Date().toISOString();
    const nota = (texto: string, tipo: "sistema" | "cambio_etapa", id: string) =>
      db().from("crm_notas").insert({ empresa_id: conv.empresa_id, prospecto_id: id, tipo, texto, usuario_nombre: "Bot vendedor" });
    if (!pros) {
      const tel = c.contacto?.telefono ?? conv.contacto?.telefono ?? null;
      const { data: nuevo, error } = await db().from("crm_prospectos").insert({
        empresa_id: conv.empresa_id, contacto: c.contacto?.nombre?.trim() || (tel ? `+${tel}` : "Contacto de WhatsApp"), telefono: tel,
        servicio, valor_estimado: valor ?? 0, etapa, origen_creacion: "whatsapp", origen_detalle: "Bot vendedor", first_conversation_id: conv.id,
      }).select("id").single();
      if (error || !nuevo) { console.error("[bot-vendedor] embudo: prospecto", error?.message); return; }
      const id = (nuevo as { id: string }).id;
      await db().from("chat_contactos").update({ prospecto_id: id, updated_at: ahora }).eq("id", c.contacto_id);
      await nota(`Lo creó el bot vendedor en ${nombres.get(etapa)}.${motivo ? ` ${motivo}.` : ""}`, "sistema", id);
      return;
    }
    const cambios: Record<string, unknown> = {};
    if (valor != null && valor > 0 && Number(pros.valor_estimado) !== valor) cambios.valor_estimado = valor;
    if (servicio && servicio !== pros.servicio) cambios.servicio = servicio;
    if (pros.etapa !== etapa) cambios.etapa = etapa;
    // Pagó: ya no hay seguimiento pendiente (se borra la próxima acción que había puesto el bot).
    if (etapa === "CERRADO" && cambios.etapa) Object.assign(cambios, { proxima_accion: null, fecha_proxima_accion: null });
    if (!Object.keys(cambios).length) return;
    await db().from("crm_prospectos").update(cambios).eq("id", pros.id);
    if (cambios.etapa) await nota(`El bot lo pasó de ${nombres.get(pros.etapa) ?? pros.etapa} a ${nombres.get(etapa)}.${motivo ? ` ${motivo}.` : ""}`, "cambio_etapa", pros.id);
  } catch (e) {
    console.error("[bot-vendedor] embudo", (e as Error).message);
  }
}

// ── Venta cerrada ────────────────────────────────────────────────────────────
/** Marca de los cierres automáticos: el bot sigue viendo los pedidos de antes de estos cierres. */
const CIERRE_BOT = "Venta confirmada (bot)";

/** La tipificación de las ventas que cierra el bot (se crea la primera vez: VENTAS › Venta confirmada (bot)). */
async function tipificacionVenta(empresaId: string): Promise<{ familia: string; estado: string; famNombre: string } | null> {
  let { data: fam } = await db().from("tipificacion_familias").select("id, nombre").eq("empresa_id", empresaId).ilike("nombre", "VENTAS").maybeSingle();
  if (!fam) {
    const r = await db().from("tipificacion_familias").insert({ empresa_id: empresaId, nombre: "VENTAS", activo: true, sort_order: 10 }).select("id, nombre").single();
    if (r.error) { console.error("[bot-vendedor] tipificación", r.error.message); return null; }
    fam = r.data;
  }
  const f = fam as { id: string; nombre: string };
  let { data: est } = await db().from("tipificacion_estados").select("id").eq("familia_id", f.id).eq("nombre", CIERRE_BOT).maybeSingle();
  if (!est) {
    const r = await db().from("tipificacion_estados").insert({ empresa_id: empresaId, familia_id: f.id, nombre: CIERRE_BOT, activo: true, sort_order: 10 }).select("id").single();
    if (r.error) { console.error("[bot-vendedor] tipificación", r.error.message); return null; }
    est = r.data;
  }
  return { familia: f.id, estado: (est as { id: string }).id, famNombre: f.nombre };
}

/**
 * Venta confirmada (pago verificado, aprobado a mano o paga al recibir): el chat se cierra tipificado,
 * como el botón Finalizar de la bandeja. El próximo mensaje del cliente arranca una charla nueva; el
 * bot igual sigue viendo ese pedido por si pregunta cuándo llega. Nunca tira.
 */
// ── ¿Se puede cerrar la venta? ───────────────────────────────────────────────
type PedidoCierre = {
  id: string; numero: number; estado: string; entrega: string | null; ubicacion: string | null; direccion: string | null;
  pago_estado: string | null; comprobante_lectura: { verificacion?: { ok?: boolean } } | null; encomienda?: unknown;
};
const COLS_CIERRE = "id, numero, estado, entrega, ubicacion, direccion, pago_estado, comprobante_lectura";

/**
 * La venta se cierra (chat tipificado VENTAS, CRM en Cerrado) recién cuando el pedido tiene el pago
 * confirmado (comprobante verificado o aprobado, o ya en caja) Y, si va con nuestro delivery, la
 * ubicación del mapa (WhatsApp, link de Google Maps o coordenadas). Encomiendas y retiros no la piden.
 * Sin pedidoId: el último pedido de la charla actual (después del último Finalizar). null = no hay.
 */
async function estadoCierre(convId: string, pedidoId?: string | null): Promise<{ id: string; etiqueta: string; falta: null | "comprobante" | "ubicacion" } | null> {
  const leer = async (cols: string) => {
    let q = db().from("pedidos_mostrador").select(cols).eq("conversacion_id", convId).eq("origen", "whatsapp").not("estado", "in", "(anulado,vencido)");
    if (pedidoId) q = q.eq("id", pedidoId);
    else {
      const fin = await ultimaFinalizada(convId);
      if (fin) q = q.gt("creado_at", fin);
    }
    return q.order("creado_at", { ascending: false }).limit(1);
  };
  // Receta 201 (encomienda): sin ella, la columna no existe.
  let { data, error } = await leer(`${COLS_CIERRE}, encomienda`);
  if (error) ({ data, error } = await leer(COLS_CIERRE));
  const p = ((data ?? []) as unknown as PedidoCierre[])[0];
  if (!p) return null;
  const etiqueta = `P-${String(p.numero).padStart(4, "0")}`;
  const pagado = p.estado === "en_caja" || p.estado === "cobrado" || (p.pago_estado === "comprobante" && !!p.comprobante_lectura?.verificacion?.ok);
  if (!pagado) return { id: p.id, etiqueta, falta: "comprobante" };
  if (p.entrega === "envio" && !p.encomienda && !p.ubicacion) {
    // Coordenadas escritas en la dirección: cuentan como ubicación (y se guardan como punto del mapa).
    const c = coordenadasEnTexto(p.direccion);
    if (!c) return { id: p.id, etiqueta, falta: "ubicacion" };
    await db().from("pedidos_mostrador").update({ ubicacion: c }).eq("id", p.id);
  }
  return { id: p.id, etiqueta, falta: null };
}

const PEDIR_UBICACION = "Para coordinar la entrega solo nos falta tu *ubicación* 📍: compartila desde WhatsApp (📎 → Ubicación) o mandanos el link de Google Maps.";

/** La última ubicación que mandó el cliente en esta charla (WhatsApp o coordenadas escritas). */
async function ubicacionReciente(convId: string, desde: string | null): Promise<string | null> {
  let q = db().from("chat_mensajes").select("tipo, contenido").eq("conversacion_id", convId).eq("from_me", false)
    .in("tipo", ["ubicacion", "texto"]).order("created_at", { ascending: false }).limit(30);
  if (desde) q = q.gt("created_at", desde);
  const { data } = await q;
  for (const m of (data ?? []) as { tipo: string; contenido: string | null }[]) {
    const c = coordenadasEnTexto(m.contenido);
    if (c) return c;
  }
  return null;
}

/**
 * Llegó la ubicación: se anota en el pedido de este chat que va con delivery, todavía no salió y no la
 * tenía (de los últimos 3 días, aunque la venta ya se haya cerrado: una persona la aprueba sin ubicación).
 */
async function anotarUbicacionEnPedido(convId: string, ubicacion: string, lugar: string | null): Promise<void> {
  const { data } = await db().from("pedidos_mostrador").select("id, empresa_id, nota, direccion, ubicacion, entrega").eq("conversacion_id", convId).eq("origen", "whatsapp")
    .in("estado", ["whatsapp", "en_caja"]).eq("entrega", "envio").is("ubicacion", null)
    .gte("creado_at", new Date(Date.now() - 3 * 86_400_000).toISOString()).order("creado_at", { ascending: false }).limit(1);
  const p = ((data ?? []) as { id: string; empresa_id: string; nota: string | null; direccion: string | null }[])[0];
  if (!p) return;
  const dir = [(p.direccion ?? "").replace(/\s*·?\s*PENDIENTE:[^·]*/i, "").trim(), lugar ? `Ubicación en el mapa: ${lugar}` : ""].filter(Boolean).join(" · ");
  // La nota deja de decir que falta la ubicación y suma la ciudad y el envío, para que el delivery sepa
  // cuánto cobrar (pasó: Dario P-0025, 24/12 — mandó la ubicación y su hoja seguía "pendiente", sin envío).
  let nota = (p.nota ?? "")
    .replace(/⚠️?\s*PENDIENTE DE UBICACI[ÓO]N:[^.]*\.\s*/i, "")
    .replace(/^Falta la ubicación[^·]*·?\s*/i, "")
    .trim();
  const ciudad = lugar?.replace(/\([^)]*\)/g, "").split(",").pop()?.trim() || null;
  if (ciudad && !/Ciudad según mapa|Envío/i.test(nota)) {
    const { data: cfg } = await db().from("bot_vendedor_config").select("envio_texto").eq("empresa_id", p.empresa_id).maybeSingle();
    const monto = tarifaDeCiudad((cfg as { envio_texto: string | null } | null)?.envio_texto, ciudad);
    nota = [`Ciudad según mapa: ${ciudad}.${monto ? ` Envío Gs ${monto} (se paga al delivery al recibir).` : ""}`, nota].filter(Boolean).join(" ");
  }
  await db().from("pedidos_mostrador").update({
    ubicacion: ubicacion.slice(0, 200), direccion: dir.slice(0, 500) || null, nota: nota.slice(0, 500) || null, updated_at: new Date().toISOString(),
  }).eq("id", p.id);
}

/** Tarifa de la ciudad en el texto de envío ("Ñemby 20.000 · Lambaré, San Lorenzo y Asunción 25.000 · …") → "20.000". */
function tarifaDeCiudad(texto: string | null | undefined, ciudad: string): string | null {
  const norm = (x: string) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
  const c = norm(ciudad);
  for (const tramo of (texto ?? "").split(/[·\n:]/)) {
    const m = tramo.match(/^(.*?)\s(\d{1,3}(?:\.\d{3})+)\b/);
    if (!m) continue;
    const ciudades = m[1].split(/,|\s[ye]\s/).map(norm).filter(Boolean);
    if (ciudades.some((x) => x === c || x.endsWith(` ${c}`) || c.endsWith(` ${x}`))) return m[2];
  }
  return null;
}

/**
 * Aviso de pago para revisar: llegó un comprobante que no coincide (cuenta, monto, fecha o repetido).
 * Campanita a los administradores y WhatsApp a los mismos teléfonos del aviso de venta. Nunca tira.
 */
async function avisarRevision(conv: Conv, etiqueta: string, v: Verificacion): Promise<void> {
  try {
    const numero = Number(etiqueta.replace(/\D/g, ""));
    const { data: ped } = await db().from("pedidos_mostrador")
      .select("total, cliente_nombre, contacto_telefono, comprobante_lectura")
      .eq("empresa_id", conv.empresa_id).eq("origen", "whatsapp").eq("numero", numero).maybeSingle();
    const p = ped as { total: number | string; cliente_nombre: string | null; contacto_telefono: string | null; comprobante_lectura: { monto?: number | null; banco_destino?: string | null; cuenta_destino?: string | null; titular_destino?: string | null } | null } | null;
    if (!p) return;
    const cliente = p.cliente_nombre?.trim() || conv.contacto?.nombre || "Sin nombre";
    const tel = (p.contacto_telefono ?? "").replace(/^595/, "0");
    const l = p.comprobante_lectura ?? {};
    const destino = [l.banco_destino, l.cuenta_destino, l.titular_destino].filter(Boolean).join(" · ");
    const motivos: string[] = [];
    if (!v.monto) motivos.push(`monto ${v.monto_leido != null ? gs(Number(v.monto_leido)) : "sin leer"} (esperado ${gs(Number(v.monto_esperado))})`);
    if (!v.fecha) motivos.push("la fecha no coincide");
    if (!v.destino) motivos.push(`otra cuenta${destino ? `: ${destino}` : ""}`);
    if (v.repetida) motivos.push("comprobante ya usado en otro pedido");
    const titulo = `Pago para revisar: ${etiqueta} · ${gs(Number(p.total))}`;
    const cuerpo = `${cliente}${tel ? ` · ${tel}` : ""} · ${motivos.join(" · ") || "no se pudo verificar"}`;

    const { data: admins } = await db().from("usuarios").select("id").eq("empresa_id", conv.empresa_id).eq("activo", true).eq("rol", "ADMIN");
    const filas = ((admins ?? []) as { id: string }[]).map((u) => ({
      empresa_id: conv.empresa_id, usuario_id: u.id, tipo: "venta", bandeja: "general", titulo: `🔎 ${titulo}`.slice(0, 200), cuerpo: cuerpo.slice(0, 500), url: "/caja/pedidos-whatsapp",
    }));
    if (filas.length) {
      const { error } = await db().from("usuario_notificaciones").insert(filas);
      if (error) console.error("[bot-vendedor] aviso de revisión (campanita)", error.message);
    }

    const { data: cfg, error: eCfg } = await db().from("bot_vendedor_config").select("aviso_venta_telefonos").eq("empresa_id", conv.empresa_id).maybeSingle();
    if (eCfg || !conv.canal) return;
    const tels = ((cfg as { aviso_venta_telefonos?: string | null } | null)?.aviso_venta_telefonos ?? "").split(/[,;\n]/).map(telefonoAviso).filter((t): t is string => !!t);
    if (!tels.length) return;
    const texto = [
      `${MARCA_AVISO_REVISION} · ${etiqueta}`,
      `👤 ${cliente}${tel ? ` · ${tel}` : ""}`,
      `💰 ${gs(Number(p.total))}`,
      `⚠️ ${motivos.join("\n⚠️ ") || "No se pudo verificar"}`,
      "Revisalo en Caja › Pedidos de WhatsApp (Revisar pago).",
    ].join("\n");
    const c = conectorPara(conv.canal.proveedor);
    for (const t of tels) {
      await c.enviarTexto({ canal: conv.canal, telefono: t, externoContacto: null }, texto).catch((err) => console.error("[bot-vendedor] aviso de revisión (WhatsApp)", (err as Error).message));
    }
  } catch (err) {
    console.error("[bot-vendedor] aviso de revisión", (err as Error).message);
  }
}

/** "0981 772 872", "+595981772872" → "595981772872" (Paraguay si empieza con 0). */
function telefonoAviso(t: string): string | null {
  const d = t.replace(/\D/g, "");
  const n = d.startsWith("0") ? `595${d.slice(1)}` : d;
  return n.length >= 10 && n.length <= 15 ? n : null;
}

/**
 * Aviso de venta confirmada (receta 205): a la campanita de los administradores del ERP y, por WhatsApp
 * desde el número del bot, a los teléfonos de bot_vendedor_config.aviso_venta_telefonos. Nunca tira.
 */
async function avisarVenta(conv: Conv, etiqueta: string, como: string): Promise<void> {
  try {
    const numero = Number(etiqueta.replace(/\D/g, ""));
    const { data: ped } = await db().from("pedidos_mostrador")
      .select("id, total, cliente_nombre, contacto_telefono, entrega, nota, items:pedido_mostrador_items(cantidad, producto_nombre)")
      .eq("empresa_id", conv.empresa_id).eq("origen", "whatsapp").eq("numero", numero).maybeSingle();
    const p = ped as {
      id: string; total: number | string; cliente_nombre: string | null; contacto_telefono: string | null; entrega: string | null; nota: string | null;
      items: { cantidad: number | string; producto_nombre: string }[] | null;
    } | null;
    if (!p) return;
    const { data: e } = await db().from("pedidos_mostrador").select("encomienda").eq("id", p.id).maybeSingle();  // receta 201
    const enc = (e as { encomienda?: { transportadora?: string; ciudad?: string } | null } | null)?.encomienda ?? null;
    const cliente = p.cliente_nombre?.trim() || conv.contacto?.nombre || "Sin nombre";
    const tel = (p.contacto_telefono ?? "").replace(/^595/, "0");
    const items = (p.items ?? []).map((i) => `${Number(i.cantidad)} × ${i.producto_nombre.charAt(0)}${i.producto_nombre.slice(1).toLowerCase()}`).join(", ");
    const ciudad = (p.nota ?? "").match(/Ciudad según mapa:\s*([^.(·]+)/i)?.[1]?.trim() ?? "";
    const entrega = enc
      ? `📦 Encomienda${enc.transportadora ? ` · ${enc.transportadora}` : ""}${enc.ciudad ? ` · ${enc.ciudad}` : ""}`
      : p.entrega === "envio" ? `🛵 Delivery${ciudad ? ` · ${ciudad}` : ""}` : "🏪 Retira";
    const titulo = `Venta confirmada: ${etiqueta} · ${gs(Number(p.total))}`;
    const cuerpo = `${cliente}${tel ? ` · ${tel}` : ""} · ${entrega.replace(/^\S+\s/, "")} · ${como}`;

    // Campanita: a los administradores activos.
    const { data: admins } = await db().from("usuarios").select("id").eq("empresa_id", conv.empresa_id).eq("activo", true).eq("rol", "ADMIN");
    const filas = ((admins ?? []) as { id: string }[]).map((u) => ({
      empresa_id: conv.empresa_id, usuario_id: u.id, tipo: "venta", bandeja: "general", titulo: `🎉 ${titulo}`.slice(0, 200), cuerpo: cuerpo.slice(0, 500), url: "/caja/pedidos-whatsapp",
    }));
    if (filas.length) {
      const { error } = await db().from("usuario_notificaciones").insert(filas);
      if (error) console.error("[bot-vendedor] aviso de venta (campanita)", error.message);
    }

    // WhatsApp desde el número del bot (sin guardarlo como chat).
    const { data: cfg, error: eCfg } = await db().from("bot_vendedor_config").select("aviso_venta_telefonos").eq("empresa_id", conv.empresa_id).maybeSingle();
    if (eCfg || !conv.canal) return;  // sin la receta 205 no hay a quién mandar
    const tels = ((cfg as { aviso_venta_telefonos?: string | null } | null)?.aviso_venta_telefonos ?? "").split(/[,;\n]/).map(telefonoAviso).filter((t): t is string => !!t);
    if (!tels.length) return;
    const texto = [`${MARCA_AVISO_VENTA} · ${etiqueta}`, `👤 ${cliente}${tel ? ` · ${tel}` : ""}`, `💰 ${gs(Number(p.total))}${items ? ` (${items})` : ""}`, entrega, `✅ ${como.charAt(0).toUpperCase()}${como.slice(1)}`].join("\n");
    const c = conectorPara(conv.canal.proveedor);
    for (const t of tels) {
      await c.enviarTexto({ canal: conv.canal, telefono: t, externoContacto: null }, texto).catch((err) => console.error("[bot-vendedor] aviso de venta (WhatsApp)", (err as Error).message));
    }
  } catch (err) {
    console.error("[bot-vendedor] aviso de venta", (err as Error).message);
  }
}

async function cerrarPorVenta(conv: Conv, etiqueta: string, como: string): Promise<void> {
  // Embudo del CRM: pagó → Cerrado (antes de la nota de cierre, que arranca una charla nueva).
  await moverEnEmbudo(conv, "CERRADO", null, null, `Pedido ${etiqueta}: ${como}`);
  try {
    const t = await tipificacionVenta(conv.empresa_id);
    const obs = `Pedido ${etiqueta}: ${como}.`;
    const ahora = new Date().toISOString();
    await db().from("chat_conversaciones").update({
      estado: "cerrada", cerrada_at: ahora, cerrada_por: null,
      cierre_familia_id: t?.familia ?? null, cierre_estado_id: t?.estado ?? null, cierre_observacion: obs,
      proxima_accion_fecha: null, proxima_accion_nota: null, seguimiento_hecho_at: null, seguimiento_hecho_por: null, updated_at: ahora,
    }).eq("id", conv.id);
    await db().from("chat_mensajes").insert({
      empresa_id: conv.empresa_id, conversacion_id: conv.id, from_me: true, tipo: "nota", estado_entrega: "enviado",
      contenido: `✅ Conversación finalizada · ${t?.famNombre ?? "VENTAS"} / ${CIERRE_BOT}\n${obs}`,
    });
  } catch (e) {
    console.error("[bot-vendedor] cerrar por venta", (e as Error).message);
  }
  await avisarVenta(conv, etiqueta, como);
}

/**
 * La tienda aprobó el pago a mano (tablero de Caja › Pedidos de WhatsApp, receta 182): se le avisa al
 * cliente por el mismo chat y el bot deja de esperar el comprobante. Nunca tira.
 */
export async function avisarPagoAprobado(conversacionId: string | null | undefined, pedidoId: string, etiqueta: string, o: { mensaje?: boolean } = {}): Promise<void> {
  if (!conversacionId) return;
  try {
    const conv = await leerConv(conversacionId);
    if (!conv?.canal?.activo) return;
    const s = await leerSesion(conv);
    if (s.pedido_id === pedidoId && s.paso === "pago") {
      s.paso = "charla";
      await guardarSesion(s);
    }
    // mensaje: false → el equipo ya le confirmó por su cuenta: solo se cierra la venta.
    if (o.mensaje !== false) await enviar(conv, `✅ ¡Pedido *${etiqueta}* confirmado! Recibimos tu pago. Ya lo estamos preparando y te avisamos por acá cuando sale. 🎉`);
    // Lo aprobó una persona: se cierra la venta igual. Si falta la ubicación (delivery), se la pide; cuando
    // la mande se anota sola en el pedido (anotarUbicacionEnPedido busca también en charlas cerradas).
    const cierre = await estadoCierre(conv.id, pedidoId);
    if (cierre?.falta === "ubicacion" && o.mensaje !== false) await enviar(conv, PEDIR_UBICACION);
    await cerrarPorVenta(conv, etiqueta, "pago aprobado por la tienda");
  } catch (e) {
    console.error("[bot-vendedor] aviso de pago aprobado", (e as Error).message);
  }
}

/** Un aviso suelto al cliente por su chat (hojas de ruta del delivery, receta 196). Nunca tira. */
export async function avisarAlCliente(conversacionId: string | null | undefined, texto: string): Promise<void> {
  if (!conversacionId) return;
  try {
    const conv = await leerConv(conversacionId);
    if (!conv?.canal?.activo) return;
    await enviar(conv, texto);
  } catch (e) {
    console.error("[bot-vendedor] aviso al cliente", (e as Error).message);
  }
}

// ── Entrada ──────────────────────────────────────────────────────────────────
export function botVendedorConfigurado(): boolean {
  return !!process.env.ANTHROPIC_API_KEY?.trim();
}

/**
 * Se llama con cada mensaje que ENTRA a la bandeja (y, por QR, cuando llega el archivo de una foto).
 * Nunca tira: un error del bot no rompe el procesamiento del mensaje.
 */
export async function botVendedor(e: EntranteVendedor): Promise<{ respondio: boolean }> {
  if (!botVendedorConfigurado()) return { respondio: false };
  let convId: string | null = null;
  try {
    const conv = await leerConv(e.conversacion_id);
    if (!conv?.canal?.activo) return { respondio: false };
    const cfg = await configDe(conv);
    if (!cfg) return { respondio: false };

    // Una persona de la empresa escribió en el chat hace poco: el bot no se mete, salvo que después
    // la hayan finalizado (Finalizar en la bandeja le devuelve el chat al bot).
    const { data: humano } = await db()
      .from("chat_mensajes")
      .select("created_at")
      .eq("conversacion_id", conv.id)
      .eq("from_me", true)
      // Una persona: escribió desde la bandeja (tiene autor) o desde el WhatsApp del celular (receta 174).
      .or("autor_usuario_id.not.is.null,desde_celular.eq.true")
      .neq("tipo", "nota")
      .gte("created_at", new Date(Date.now() - HUMANO_MS).toISOString())
      .order("created_at", { ascending: false })
      .limit(1);
    const ultimoHumano = (humano?.[0] as { created_at: string } | undefined)?.created_at ?? null;
    if (ultimoHumano && !(await finalizadaDespuesDe(conv.id, ultimoHumano))) return { respondio: false };

    const contenido = (e.contenido ?? "").trim();
    // Por QR la foto llega en dos tiempos: primero el cartel "[imagen]" y después el archivo, que vuelve a
    // llamar acá con media_path. Se contesta recién con el archivo (si no, se contestaría dos veces).
    if (!e.media_path && (contenido === "[imagen]" || contenido === "[documento]")) return { respondio: false };
    // Con epígrafe ("¿tienen este?") también se espera el archivo: si no, el bot contesta sin ver la foto.
    if (e.media_pendiente && !e.media_path) return { respondio: false };

    if (!(await tomarTurno(conv))) return { respondio: false };
    convId = conv.id;
    let s = await leerSesion(conv);
    if (s.paso === "humano") {
      if (Date.now() - Date.parse(s.updated_at) < HUMANO_MS && !(await finalizadaDespuesDe(conv.id, s.updated_at))) return { respondio: false };
      s.paso = "charla";
    }
    // Finalizado desde la bandeja después de la última vuelta del bot: carrito, datos y pedido en curso se olvidan.
    const fin = await ultimaFinalizada(conv.id);
    if (fin && Date.parse(s.updated_at) < Date.parse(fin)) {
      // El tope diario de respuestas también vuelve a cero: finalizar es una decisión de una persona.
      s = { ...s, categoria_id: null, carrito: [], datos: {}, paso: "charla", pedido_id: null, turnos_dia: 0 };
    }
    if (e.tipo === "ubicacion" && contenido) {
      s.datos.ubicacion = contenido.slice(0, 200);
      // La ciudad real del punto (la tarifa de envío va por ciudad): null si el mapa no responde.
      const lugar = await lugarDeUbicacion(s.datos.ubicacion);
      s.datos.ubicacion_lugar = lugar ? textoLugar(lugar) : null;
    } else if (linkDeMaps(contenido)) {
      // Un link de Google Maps en vez de la ubicación de WhatsApp: se saca de ahí el punto y su ciudad.
      const r = await ubicacionDeLinkMaps(linkDeMaps(contenido)!);
      if (r) {
        s.datos.ubicacion = r.ubicacion;
        s.datos.ubicacion_lugar = r.lugar ? textoLugar(r.lugar) : null;
      }
    } else if (coordenadasEnTexto(contenido)) {
      // Coordenadas escritas ("-25.33, -57.57"): valen como ubicación.
      s.datos.ubicacion = coordenadasEnTexto(contenido)!;
      const lugar = await lugarDeUbicacion(s.datos.ubicacion);
      s.datos.ubicacion_lugar = lugar ? textoLugar(lugar) : null;
    }
    // La ubicación que llegó mientras el bot contestaba otro mensaje no pasó por acá (no tomó el turno):
    // se busca en los mensajes de esta charla (pasó: David, 23/12, la mandó durante una respuesta).
    if (!s.datos.ubicacion) {
      const r = await ubicacionReciente(conv.id, fin);
      if (r) {
        s.datos.ubicacion = r;
        const lugar = await lugarDeUbicacion(r);
        s.datos.ubicacion_lugar = lugar ? textoLugar(lugar) : null;
        await anotarUbicacionEnPedido(conv.id, r, s.datos.ubicacion_lugar ?? null);
      }
    }
    // Si un pedido de esta charla esperaba la ubicación, se anota ya (después de responder se ve si se cierra).
    if (s.datos.ubicacion && (e.tipo === "ubicacion" || linkDeMaps(contenido) || coordenadasEnTexto(contenido))) {
      await anotarUbicacionEnPedido(conv.id, s.datos.ubicacion, s.datos.ubicacion_lugar ?? null);
    }

    // Esperando el comprobante y llegó una foto o un PDF: se toma como comprobante, sin pasar por Claude.
    if (s.paso === "pago" && s.pedido_id && (e.tipo === "imagen" || e.tipo === "documento") && e.media_path) {
      await tomarComprobante(conv, s, e);
      return { respondio: true };
    }
    // La foto con epígrafe ya se contestó cuando llegó el texto: el archivo solo servía como comprobante.
    // Si el bot ya contestó después de este mensaje (ej. por otro mensaje del cliente), no se repite.
    if (e.archivoTardio) {
      const { data: fila } = await db().from("chat_mensajes").select("created_at").eq("id", e.mensaje_id).maybeSingle();
      const desde = (fila as { created_at: string } | null)?.created_at;
      if (desde) {
        const { data: despues } = await db().from("chat_mensajes").select("id").eq("conversacion_id", conv.id).eq("from_me", true).neq("tipo", "nota").gt("created_at", desde).limit(1);
        if (despues?.length) return { respondio: false };
      }
    }

    const hoy = new Date().toLocaleDateString("en-CA", { timeZone: "America/Asuncion" });
    if (s.turnos_fecha !== hoy) {
      s.turnos_fecha = hoy;
      s.turnos_dia = 0;
    }
    // Sin tope de respuestas por día (pedido de Ivan, 03/12/2026): turnos_dia queda solo como dato.

    const categorias = await categoriasVisibles(conv.empresa_id);
    // Mensajes que llegan mientras el bot piensa: se contestan en la vuelta siguiente (hasta 3).
    let respondio = false;
    let atendido: string | null = null;
    let tardio: string | null = e.reubicar ? e.mensaje_id : null;
    for (let vuelta = 0; vuelta < 4; vuelta++) {
      // Mucha gente manda en ráfaga ("ubicación" + "Ricardo Rodríguez"): si el último mensaje acaba de
      // llegar, se esperan 5 s para leer todo y contestar junto.
      await esperarRafaga(conv.id);
      const { mensajes, ultimoEntrante } = await historia(conv.id, tardio);
      tardio = null;
      if (!mensajes.length || mensajes[mensajes.length - 1].role !== "user" || ultimoEntrante === atendido) break;
      atendido = ultimoEntrante;
      s.turnos_dia += 1;
      const ctx: Ctx = { conv, cfg, s, categorias, fin: false, envios: 0, ventaCerrada: null };
      const parar = mostrarEscribiendo(conv);
      let respuesta: string | null;
      try {
        respuesta = await conversar(ctx, mensajes);
      } finally {
        parar();
      }
      s = ctx.s;
      if (ctx.fin) return { respondio: true };
      await guardarSesion(s);
      // Mientras pensaba la respuesta, el cliente mandó otra cosa (ej. el nombre que le iba a pedir): esa
      // respuesta ya quedó vieja. Si no hizo nada que cambie el pedido, no se manda y se contesta todo junto.
      const MUTAN = new Set(["confirmar_pedido", "pagar_mitad", "completar_entrega", "pasar_a_humano"]);
      if (respuesta && ctx.envios === 0 && !(ctx.herramientas ?? []).some((h) => MUTAN.has(h)) && (await entranteNuevo(conv.id, ultimoEntrante))) {
        console.info("[bot-vendedor] llegó otro mensaje mientras respondía: se contesta todo junto");
        atendido = null;
        continue;
      }
      if (respuesta && desdiceUnPedido(respuesta)) {
        // El bot quiso desdecirse de un pedido. Si el chat tiene pedidos registrados, eso es falso:
        // no sale, y en su lugar se confirma el último.
        const [ultimo] = await pedidosDelChat(conv.id);
        if (ultimo && ultimo.estado !== "anulado") {
          console.warn("[bot-vendedor] respuesta que negaba un pedido registrado: no se envió", ultimo.etiqueta);
          respuesta = `Tu pedido *${ultimo.etiqueta}* está registrado ✅ Ya lo tenemos y te avisamos por acá cuando esté listo. ¡Gracias! 🙌`;
        }
      }
      if (respuesta) {
        await enviar(conv, respuesta);
        respondio = true;
        // Se cierra la venta recién con el pago confirmado y la ubicación (si va con delivery): nunca sin comprobante.
        const cierre = await estadoCierre(conv.id);
        if (cierre && !cierre.falta) {
          await cerrarPorVenta(conv, cierre.etiqueta, "pago y entrega completos");
          break;
        }
        // Entró algo del cliente justo mientras salía la respuesta (pasó el 28/12 a las 22:42: la ubicación
        // llegó 1 s antes que la respuesta que se la pedía y quedó sin contestar): otra vuelta con eso al final.
        const nuevo = await ultimoEntranteId(conv.id);
        if (nuevo && nuevo !== ultimoEntrante) tardio = nuevo;
      } else if (ctx.envios > 0) {
        respondio = true;
      } else if (!respondio) {
        await pasarAHumano(conv, s, "Te paso con una persona del equipo para seguir. En breve te responden por acá. 🙌");
        return { respondio: true };
      }
    }
    if (respondio) await segmentar(conv, s);
    return { respondio };
  } catch (err) {
    console.error("[bot-vendedor]", (err as Error).message);
    return { respondio: false };
  } finally {
    if (convId) await soltarTurno(convId);
  }
}

// ── Seguimiento automático por etapa (receta 200) ────────────────────────────
/**
 * Plan por etapa del embudo: horas desde el último mensaje del cliente para el 1.º y el 2.º
 * seguimiento, y cuándo pasa a Perdido si sigue sin contestar. Qué busca cada mensaje va a la IA.
 */
const PLAN_SEGUIMIENTO: Record<Exclude<EtapaBot, "CERRADO">, { horas: [number, number]; perdido: number; objetivo: [string, string] }> = {
  BIENVENIDA: {
    horas: [3, 24], perdido: 48,
    objetivo: [
      "No contestó el saludo. Retomá con una pregunta corta y canchera para que diga cuántos quiere (recordá la promo si la hay).",
      "Segundo intento: va con la foto del producto/guía. Texto cortito tipo \"mirá todo lo que trae\" y una pregunta para cerrar.",
    ],
  },
  NEGOCIANDO: {
    horas: [2, 24], perdido: 48,
    objetivo: [
      "Consultó y se quedó. Retomá puntualmente lo último que preguntó o le interesó y cerrá con una pregunta concreta (cuántos lleva).",
      "Segundo intento: recordatorio corto con el precio y la promo, y una pregunta para cerrar.",
    ],
  },
  DATOS_ENTREGA: {
    horas: [1, 6], perdido: 48,
    objetivo: [
      "Ya eligió qué lleva y faltan datos para la entrega. Pedí SOLO lo que falta según la charla (ubicación, ciudad, nombre), en una línea.",
      "Segundo intento: lo mismo, todavía más corto.",
    ],
  },
  FALTA_COMPROBANTE: {
    horas: [1, 6], perdido: 24,
    objetivo: [
      "Registró el pedido y falta el pago. Preguntá si pudo hacer la transferencia y pedí la foto del comprobante para confirmarlo.",
      "Segundo intento: recordale que el pedido está reservado y que falta el comprobante; los datos de la cuenta van abajo de tu texto (no los repitas).",
    ],
  },
};
const SEGUIMIENTO_HORARIO: [number, number] = [9, 21];

const horaPY = () => Number(new Date().toLocaleString("en-US", { timeZone: "America/Asuncion", hour: "2-digit", hour12: false })) % 24;

/** La IA escribe el seguimiento con la charla a la vista. null = no supo (no se manda nada). */
async function redactarSeguimiento(cfg: ConfigBot, categorias: Categoria[], convId: string, etapa: string, objetivo: string): Promise<string | null> {
  cliente ??= new Anthropic({ timeout: 60_000, maxRetries: 2 });
  const { mensajes } = await historia(convId);
  const charla = mensajes
    .map((m) => `${m.role === "user" ? "CLIENTE" : "VOS"}: ${(Array.isArray(m.content) ? m.content : [])
      .map((b) => ("text" in b ? b.text : "")).join(" ").trim()}`)
    .filter((l) => !/:\s*$/.test(l)).slice(-30).join("\n");
  const r = await cliente.messages.create({
    model: MODELO,
    max_tokens: 600,
    system: [
      { type: "text", text: sistemaFijo(cfg, categorias), cache_control: { type: "ephemeral" } },
      { type: "text", text:
        "AHORA NO ESTÁS RESPONDIENDO: el cliente dejó de contestar y vas a escribirle un SEGUIMIENTO por tu cuenta. " +
        "Un solo mensaje de WhatsApp, corto (1 o 2 líneas), con el mismo tono de la tienda, sin saludar de nuevo como si fuera la primera vez, " +
        "sin presionar y sin inventar datos (precios, promos, plazos) que no estén en las instrucciones. No uses ¡ ni ¿ al inicio. " +
        "Devolvé SOLO el texto del mensaje, sin comillas ni explicaciones." },
    ],
    messages: [{ role: "user", content: `Etapa del cliente: ${etapa}.\nObjetivo de este seguimiento: ${objetivo}\n\nLa charla hasta ahora:\n${charla || "(solo el saludo del bot)"}` }],
  });
  if (r.stop_reason === "refusal") return null;
  const t = r.content.filter((b): b is Anthropic.TextBlock => b.type === "text").map((b) => b.text).join("\n").trim().replace(/^["“]|["”]$/g, "");
  return t.length >= 3 && t.length <= 600 ? t : null;
}

let seguimientoCorriendo = false;

/**
 * Una pasada del seguimiento (la llama el pump cada 5 min). Por cada prospecto del embudo del bot que
 * no contesta: 1.º y 2.º seguimiento según el plan (solo de 9 a 21 h, solo si el chat lo lleva el bot
 * y ninguna persona escribió), y después Perdido (con el pedido sin pago anulado). Nunca tira.
 */
export async function correrSeguimientos(): Promise<{ enviados: number; perdidos: number }> {
  const res = { enviados: 0, perdidos: 0 };
  if (seguimientoCorriendo || !botVendedorConfigurado()) return res;
  seguimientoCorriendo = true;
  try {
    const { data: cfgs, error } = await db().from("bot_vendedor_config").select("empresa_id").eq("activo", true).eq("seguimiento_activo", true);
    if (error) return res; // sin la receta 200
    for (const { empresa_id } of (cfgs ?? []) as { empresa_id: string }[]) {
      // Los números del equipo (los que reciben el aviso de venta, receta 205) nunca se recontactan:
      // son pruebas internas, no clientes.
      const { data: av } = await db().from("bot_vendedor_config").select("aviso_venta_telefonos").eq("empresa_id", empresa_id).maybeSingle();
      const equipo = new Set(((av as { aviso_venta_telefonos?: string | null } | null)?.aviso_venta_telefonos ?? "").split(/[,;\n]/).map(telefonoAviso).filter((t): t is string => !!t));
      const { data: pros } = await db().from("crm_prospectos")
        .select("id, etapa, seg_etapa, seg_ref, seg_n, first_conversation_id")
        .eq("empresa_id", empresa_id).not("first_conversation_id", "is", null)
        .in("etapa", Object.keys(PLAN_SEGUIMIENTO)).limit(500);
      for (const p of (pros ?? []) as { id: string; etapa: keyof typeof PLAN_SEGUIMIENTO; seg_etapa: string | null; seg_ref: string | null; seg_n: number; first_conversation_id: string }[]) {
        try {
          const hecho = await seguirProspecto(p, equipo);
          if (hecho === "enviado") res.enviados += 1;
          if (hecho === "perdido") res.perdidos += 1;
        } catch (e) {
          console.error("[bot-vendedor] seguimiento", p.id, (e as Error).message);
        }
      }
    }
  } finally {
    seguimientoCorriendo = false;
  }
  return res;
}

async function seguirProspecto(p: { id: string; etapa: keyof typeof PLAN_SEGUIMIENTO; seg_etapa: string | null; seg_ref: string | null; seg_n: number; first_conversation_id: string }, equipo: Set<string> = new Set()): Promise<"enviado" | "perdido" | null> {
  const plan = PLAN_SEGUIMIENTO[p.etapa];
  const conv = await leerConv(p.first_conversation_id);
  if (!conv?.canal?.activo) return null;
  if (equipo.has((conv.contacto?.telefono ?? "").replace(/\D/g, ""))) return null;
  // El chat tiene que estar en manos del bot: ni tomado por una persona ni con alguien escribiendo.
  const { data: cv } = await db().from("chat_conversaciones").select("bot_atiende").eq("id", conv.id).maybeSingle();
  if (cv && (cv as { bot_atiende?: boolean }).bot_atiende === false) return null;
  const s = await leerSesion(conv);
  if (s.paso === "humano") return null;
  const { data: humano } = await db().from("chat_mensajes").select("id").eq("conversacion_id", conv.id).eq("from_me", true)
    .or("autor_usuario_id.not.is.null,desde_celular.eq.true").neq("tipo", "nota").gte("created_at", new Date(Date.now() - HUMANO_MS).toISOString()).limit(1);
  if ((humano ?? []).length) return null;

  // El reloj corre desde el último mensaje del cliente, y solo si el último en hablar fue el bot.
  const { data: ult } = await db().from("chat_mensajes").select("from_me, created_at").eq("conversacion_id", conv.id)
    .not("tipo", "in", "(nota,sistema,reaccion)").order("created_at", { ascending: false }).limit(40);
  const filas = (ult ?? []) as { from_me: boolean; created_at: string }[];
  if (!filas.length || !filas[0].from_me) return null;
  const ref = filas.find((m) => !m.from_me)?.created_at ?? filas[filas.length - 1].created_at;
  const n = p.seg_etapa === p.etapa && p.seg_ref && Date.parse(p.seg_ref) === Date.parse(ref) ? p.seg_n : 0;
  const horas = (Date.now() - Date.parse(ref)) / 3_600_000;
  const proximo = (k: number) => (k < 2 ? new Date(Date.parse(ref) + plan.horas[k] * 3_600_000) : new Date(Date.parse(ref) + plan.perdido * 3_600_000)).toISOString();
  // Lo que viene se ve en la tarjeta del CRM (Próxima acción): "Bot: 2.º seguimiento 15:30" o "Bot: pasa a Perdido".
  const proximaAccion = (k: number) => {
    const iso = proximo(k);
    const f = new Date(iso);
    const horaTxt = f.toLocaleTimeString("es-PY", { timeZone: "America/Asuncion", hour: "2-digit", minute: "2-digit", hour12: false });
    return {
      seg_proximo_at: iso,
      proxima_accion: k < 2 ? `Bot: ${k + 1}.º seguimiento ${horaTxt}` : `Bot: pasa a Perdido ${horaTxt}`,
      fecha_proxima_accion: f.toLocaleDateString("en-CA", { timeZone: "America/Asuncion" }),
    };
  };
  const guardar = (cambios: Record<string, unknown>) => db().from("crm_prospectos").update({ seg_etapa: p.etapa, seg_ref: ref, ...cambios }).eq("id", p.id);
  const nota = (texto: string, tipo: "sistema" | "cambio_etapa" = "sistema") =>
    db().from("crm_notas").insert({ empresa_id: conv.empresa_id, prospecto_id: p.id, tipo, texto, usuario_nombre: "Bot vendedor" });

  // Sin respuesta después de los 2 seguimientos → Perdido (el pedido sin pago se anula).
  if (n >= 2 && horas >= plan.perdido) {
    let extra = "";
    if (p.etapa === "FALTA_COMPROBANTE") {
      const fin = await ultimaFinalizada(conv.id);
      let q = db().from("pedidos_mostrador").select("id, numero").eq("conversacion_id", conv.id).eq("origen", "whatsapp").eq("estado", "whatsapp")
        .eq("forma_pago", "transferencia").neq("pago_estado", "comprobante");
      if (fin) q = q.gt("creado_at", fin);
      const { data: peds } = await q;
      for (const ped of (peds ?? []) as { id: string; numero: number }[]) {
        await db().from("pedidos_mostrador").update({
          estado: "anulado", anulado_at: new Date().toISOString(), anulado_por_nombre: "Bot vendedor",
          motivo_anulacion: "Sin pago: no mandó el comprobante", updated_at: new Date().toISOString(),
        }).eq("id", ped.id).eq("estado", "whatsapp");
        extra += ` Anuló la reserva del pedido P-${String(ped.numero).padStart(4, "0")}.`;
      }
      if (s.pedido_id) { s.pedido_id = null; s.paso = "charla"; await guardarSesion(s); }
    }
    await db().from("crm_prospectos").update({ etapa: "PERDIDO", motivo_perdida: "No contestó los seguimientos", seg_proximo_at: null, proxima_accion: null, fecha_proxima_accion: null }).eq("id", p.id);
    await nota(`El bot lo pasó a Perdido: no contestó en ${plan.perdido} h ni a los 2 seguimientos.${extra}`, "cambio_etapa");
    return "perdido";
  }
  if (n >= 2 || horas < plan.horas[n]) {
    // Solo se escribe si cambió algo (si no, el prospecto "se actualizaría" cada 5 minutos).
    if (!(p.seg_etapa === p.etapa && p.seg_ref && Date.parse(p.seg_ref) === Date.parse(ref) && p.seg_n === n)) await guardar({ seg_n: n, ...proximaAccion(n) });
    return null;
  }
  // Solo de 9 a 21 h (Paraguay): fuera de horario espera a la mañana.
  const h = horaPY();
  if (h < SEGUIMIENTO_HORARIO[0] || h >= SEGUIMIENTO_HORARIO[1]) return null;

  const cfg = await configDe(conv);
  if (!cfg) return null;
  const categorias = await categoriasVisibles(conv.empresa_id);
  let texto = await redactarSeguimiento(cfg, categorias, conv.id, p.etapa, plan.objetivo[n]);
  if (!texto) return null;
  let foto: { url: string; nombre: string } | undefined;
  if (p.etapa === "BIENVENIDA" && n === 1) {
    const [prod] = (await productosVendibles(conv.empresa_id, { categorias: categorias.map((c) => c.id) }, 20)).filter((x) => /^https?:\/\//i.test(x.imagen_url ?? ""));
    if (prod) foto = { url: prod.imagen_url!, nombre: `${prod.nombre}.jpg` };
  }
  if (p.etapa === "FALTA_COMPROBANTE" && n === 1 && cfg.cuentas.length) texto += `\n\n${textoCuentas(cfg.cuentas)}`;
  // Se marca antes de mandar: si dos pasadas se cruzan, no sale dos veces.
  const { data: tomado } = await db().from("crm_prospectos").update({ seg_etapa: p.etapa, seg_ref: ref, seg_n: n + 1, seg_ultimo_at: new Date().toISOString(), ...proximaAccion(n + 1) })
    .eq("id", p.id).eq("seg_n", p.seg_n).select("id");
  if (!(tomado ?? []).length) return null;
  await enviar(conv, texto, foto);
  const nombres: Record<string, string> = { BIENVENIDA: "Bienvenida", NEGOCIANDO: "Negociando", DATOS_ENTREGA: "Datos de entrega", FALTA_COMPROBANTE: "Falta comprobante" };
  await nota(`El bot mandó el ${n + 1}.º seguimiento de ${nombres[p.etapa]}: "${texto.split("\n")[0].slice(0, 160)}"`);
  return "enviado";
}

/**
 * Si el último mensaje del chat es del cliente y nadie lo contestó, se lo pasa al bot (que decide como
 * siempre). Lo usan el rescate y "Mandar a bot", para que conteste en el momento lo que quedó pendiente.
 */
export async function contestarPendiente(convId: string, canalId: string | null = null, ahora = Date.now(), minEsperaMs = 30_000): Promise<boolean> {
  const { data: ult } = await db().from("chat_mensajes").select("id, from_me, tipo, contenido, media_path, media_mime, created_at")
    .eq("conversacion_id", convId).not("tipo", "in", "(nota,sistema,reaccion)").order("created_at", { ascending: false }).limit(4);
  const filas = (ult ?? []) as { id: string; from_me: boolean; tipo: string; contenido: string | null; media_path: string | null; media_mime: string | null; created_at: string }[];
  // Mandar a bot (minEsperaMs 0): si lo último es el aviso del bot "te paso con una persona", lo que
  // quedó sin contestar es el mensaje del cliente de antes (Gabriel, 29/12: volvió al bot y no pasó nada).
  let i = 0;
  if (minEsperaMs === 0) while (i < filas.length - 1 && filas[i].from_me && /te paso con una persona/i.test(filas[i].contenido ?? "")) i++;
  const m = filas[i];
  if (!m || m.from_me || ahora - Date.parse(m.created_at) < minEsperaMs) return false;
  // Foto o audio cuyo archivo todavía no llegó: lo contesta la llegada del archivo.
  if (!m.media_path && ["imagen", "documento", "audio", "video"].includes(m.tipo)) return false;
  const conv = await leerConv(convId);
  if (!conv?.canal?.activo || (canalId && conv.canal.id !== canalId)) return false;
  const r = await botVendedor({ conversacion_id: convId, mensaje_id: m.id, tipo: m.tipo, contenido: m.contenido, media_path: m.media_path, media_mime: m.media_mime, reubicar: i > 0 });
  if (!r.respondio) return false;
  // Si en esa respuesta pasó el chat a una persona, va a los asesores (no a la vista "Bot"):
  // pasó con el chat de David Ávalos (28/12), que quedó en "Bot" con la etiqueta "Pide asesor".
  const { data: ses } = await db().from("bot_vendedor_sesiones").select("paso").eq("conversacion_id", convId).maybeSingle();
  await db().from("chat_conversaciones").update({ bot_atiende: (ses as { paso?: string } | null)?.paso !== "humano" }).eq("id", convId);
  console.info("[bot-vendedor] se contestó un chat que había quedado sin respuesta", convId);
  return true;
}

// ── Rescate: chats que quedaron sin respuesta ────────────────────────────────
/**
 * Un reinicio del servidor (cada deploy) o un error corta la respuesta que el bot estaba armando y ese
 * cliente queda sin contestar. Al arrancar y en cada pasada del pump se buscan los chats cuyo último
 * mensaje es del cliente (de hace más de 30 s y menos de 2 h) y se le vuelven a pasar al bot, que
 * decide como siempre (si hay una persona atendiendo, no se mete). Nunca tira.
 */
export async function rescatarSinRespuesta(): Promise<number> {
  if (!botVendedorConfigurado()) return 0;
  let rescatados = 0;
  try {
    const { data: cfgs, error } = await db().from("bot_vendedor_config").select("empresa_id, canal_id").eq("activo", true);
    if (error) return 0;
    const ahora = Date.now();
    for (const cfg of (cfgs ?? []) as { empresa_id: string; canal_id: string | null }[]) {
      const { data: recientes } = await db().from("chat_mensajes")
        .select("conversacion_id").eq("empresa_id", cfg.empresa_id).eq("from_me", false)
        .gte("created_at", new Date(ahora - 2 * 3_600_000).toISOString()).lte("created_at", new Date(ahora - 30_000).toISOString())
        .order("created_at", { ascending: false }).limit(200);
      const convs = [...new Set(((recientes ?? []) as { conversacion_id: string }[]).map((r) => r.conversacion_id))];
      for (const convId of convs) {
        if (await contestarPendiente(convId, cfg.canal_id, ahora)) rescatados += 1;
      }
    }
  } catch (e) {
    console.error("[bot-vendedor] rescate", (e as Error).message);
  }
  return rescatados;
}
