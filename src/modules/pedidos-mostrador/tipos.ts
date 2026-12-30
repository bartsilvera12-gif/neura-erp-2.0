/**
 * Pedidos de mostrador (receta 77). Compartido cliente/servidor.
 * El vendedor arma el pedido en Caja › Pedidos (/caja/pedidos) y lo envía a caja con un número
 * (P-0042); la caja lo cobra en Nueva venta (bandeja "Pedidos por cobrar" o escaneando el código
 * del comprobante). Vencen al cierre del día (hora de Paraguay). No reservan stock.
 */
import type { ModsSeleccion, ModsSnapshot } from "@/modules/mesas/modificadores";

export type EstadoPedidoMostrador = "en_caja" | "cobrado" | "vencido" | "anulado" | "whatsapp";

export const ESTADOS_PEDIDO_MOSTRADOR: Record<EstadoPedidoMostrador, { texto: string; clase: string }> = {
  en_caja: { texto: "En caja", clase: "bg-sky-50 text-sky-800 ring-sky-200" },
  cobrado: { texto: "Cobrado", clase: "bg-emerald-50 text-emerald-800 ring-emerald-200" },
  vencido: { texto: "Vencido", clase: "bg-amber-50 text-amber-900 ring-amber-200" },
  anulado: { texto: "Anulado", clase: "bg-slate-100 text-slate-600 ring-slate-200" },
  // Receta 172: lo tomó el bot por WhatsApp y espera que la tienda lo prepare y lo envíe a caja.
  whatsapp: { texto: "WhatsApp · por preparar", clase: "bg-violet-50 text-violet-800 ring-violet-200" },
};

export type ItemPedidoMostrador = {
  id: string;
  producto_id: string | null;
  nombre: string;
  sku: string | null;
  cantidad: number;
  /** precio_base (lista con el descuento del producto) + precio_mods */
  precio_unitario: number;
  precio_base: number;
  precio_mods: number;
  total: number;
  modificadores: ModsSnapshot | null;
  modificadores_texto: string | null;
  /** true = el precio base del pedido es el de hoy */
  precio_de_hoy: boolean;
};

export type PedidoMostrador = {
  id: string;
  numero: number;
  /** "P-0042" */
  etiqueta: string;
  estado: EstadoPedidoMostrador;
  fecha: string;
  /** Cambia con cada edición / anulación: la caja cobra la versión que cargó. */
  version: string;
  sucursal: { id: string; nombre: string };
  cliente: { id: string | null; nombre: string } | null;
  nota: string | null;
  total: number;
  creado_at: string;
  creado_por: string | null;
  vendedor: string | null;
  editado_at: string | null;
  venta: { id: string; numero: string; total: number; estado: string } | null;
  cobrado_at: string | null;
  cobrado_por_nombre: string | null;
  total_cobrado: number | null;
  modificado_en_caja: boolean;
  anulado_at: string | null;
  anulado_por_nombre: string | null;
  motivo_anulacion: string | null;
  items: ItemPedidoMostrador[];
  /** Receta 172: 'whatsapp' = lo tomó el bot vendedor. */
  origen?: "mostrador" | "whatsapp";
  whatsapp?: DatosPedidoWhatsapp | null;
  /** Receta 196: su entrega con el delivery (la agrega GET /api/pedidos-mostrador/whatsapp). */
  entrega_ruta?: EntregaRutaPedido | null;
  /** Receta 201: va por transportadora (encomienda), no con el delivery propio. La agrega GET /api/pedidos-mostrador/whatsapp. */
  encomienda?: { transportadora?: string; ciudad?: string; despachada_at?: string | null } | null;
  /** Receta 207: marcado como entregado a mano en el tablero (cuándo y quién). */
  entregado?: { at: string; por: string | null } | null;
};

/** Receta 196: en qué hoja de ruta va un pedido y cómo va. */
export type EstadoParadaRuta = "asignado" | "en_camino" | "entregado" | "no_entregado";
export type EntregaRutaPedido = {
  parada_id: string; ruta_id: string; ruta_numero: number; repartidor: string; estado: EstadoParadaRuta;
  motivo: string | null; en_camino_at: string | null; entregado_at: string | null;
};
/** Receta 198: un delivery con su página fija (link = /delivery/<token>). */
/** Receta 203: un punto de partida guardado para las hojas de ruta. */
export type Partida = { id: string; nombre: string; lat: number; lng: number; predeterminada: boolean };
export type Repartidor = { id: string; nombre: string; telefono: string | null; activo: boolean; link: string };
/** Una hoja de ruta, para el tablero. */
export type HojaDeRuta = {
  id: string; numero: number; repartidor: string; repartidor_id: string | null; repartidor_telefono: string | null; estado: string; creado_at: string;
  creado_por_nombre: string | null; link: string; paradas: { pedido_id: string; etiqueta: string; cliente: string; estado: EstadoParadaRuta; comentario?: string | null; motivo?: string | null; ciudad?: string | null }[];
  /** Receta 204: comentario de la tienda para toda la ruta. */
  comentario?: string | null;
};

/** Lo que el bot vendedor anotó del pedido (receta 172). */
export type DatosPedidoWhatsapp = {
  conversacion_id: string | null;
  telefono: string | null;
  entrega: "envio" | "retiro" | null;
  direccion: string | null;
  /** "lat,lng" o lo que compartió por WhatsApp */
  ubicacion: string | null;
  forma_pago: "al_recibir" | "transferencia" | null;
  pago_estado: "pendiente" | "comprobante" | null;
  comprobante_path: string | null;
  comprobante_mime: string | null;
  comprobante_lectura: {
    es_comprobante?: boolean; monto?: number | null; fecha?: string | null; referencia?: string | null; banco_origen?: string | null; titular_origen?: string | null;
    // Receta 181: lo que la base comparó contra el pedido.
    verificacion?: {
      ok: boolean; legible: boolean; monto: boolean; fecha: boolean; destino: boolean; referencia: boolean; repetida: boolean;
      monto_leido: number | null; monto_esperado?: number | null; sena_pct?: number | null; motivos: string[];
      /** Receta 182: la tienda lo aprobó a mano. */
      manual?: boolean; aprobado_por?: string | null;
    };
  } | null;
  comprobante_at: string | null;
  /** URL firmada (la agrega GET /api/pedidos-mostrador/whatsapp) */
  comprobante_url?: string | null;
};

/** GET /api/pedidos-mostrador */
export type ListaPedidosMostrador = {
  ahora: string;
  hoy: string;
  puede_ver_todos: boolean;
  puede_cobrar: boolean;
  todos: boolean;
  usuario_id: string;
  sucursal: { id: string; nombre: string } | null;
  deposito_id: string | null;
  pedidos: PedidoMostrador[];
};

/** GET /api/pedidos-mostrador/por-cobrar?caja=<id> */
export type PedidosPorCobrar = { ahora: string; caja_id?: string; pedidos: PedidoMostrador[] };

export const URL_PEDIDOS = "/api/pedidos-mostrador";
export const urlPedidosPorCobrar = (cajaId: string) => `/api/pedidos-mostrador/por-cobrar?caja=${cajaId}`;

/** Línea que se manda al guardar. */
export type LineaPedidoEnviar = { producto_id: string; cantidad: number; mods?: ModsSeleccion };

/** "P-0042" */
export const etiquetaPedido = (n: number) => `P-${String(n).padStart(4, "0")}`;
/** Lo que lleva el código de barras del comprobante (sin guion: todos los lectores lo tipean igual). */
export const codigoBarrasPedido = (n: number) => `P${String(n).padStart(4, "0")}`;

/**
 * ¿Lo escrito / escaneado es un número de pedido? "P-0042", "P0042", "p 42", "P'0042" (lector con
 * otra distribución de teclado) → 42. Un número solo NO (choca con códigos de producto).
 */
export function numeroDePedido(texto: string): number | null {
  const m = /^\s*p\s*[-'_/\s]?\s*0*(\d{1,7})\s*$/i.exec(texto);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? n : null;
}
