/**
 * Precios por lista (mayorista / distribuidor). Compartido formulario, API y Caja.
 *   · El mayorista y el distribuidor son rebajas sobre el precio de venta: ninguno puede superarlo.
 *   · Cada producto dice desde cuántas unidades se aplica cada lista (receta 184). Sin dato:
 *     10 (mayorista) y 20 (distribuidor), la regla que antes estaba fija en la Caja.
 */
export const CANTIDAD_MAYORISTA_DEFECTO = 10;
export const CANTIDAD_DISTRIBUIDOR_DEFECTO = 20;

type Minimos = { cantidad_minima_mayorista?: number | null; cantidad_minima_distribuidor?: number | null };
type Precios = { precio_mayorista?: number | null; precio_distribuidor?: number | null };

export const cantidadMayorista = (p: Minimos) => (Number(p.cantidad_minima_mayorista) > 0 ? Number(p.cantidad_minima_mayorista) : CANTIDAD_MAYORISTA_DEFECTO);
export const cantidadDistribuidor = (p: Minimos) => (Number(p.cantidad_minima_distribuidor) > 0 ? Number(p.cantidad_minima_distribuidor) : CANTIDAD_DISTRIBUIDOR_DEFECTO);

/**
 * Lista que le toca a una línea por su cantidad, con los mínimos del producto. Una lista sin
 * precio cargado no cuenta: con 25 unidades y sin precio distribuidor, va el mayorista (antes
 * caía al precio de venta y llevar más salía más caro que llevar 10).
 */
export function listaPorCantidad(cantidad: number, p: Minimos & Precios): "minorista" | "mayorista" | "distribuidor" {
  if (cantidad >= cantidadDistribuidor(p) && Number(p.precio_distribuidor) > 0) return "distribuidor";
  if (cantidad >= cantidadMayorista(p) && Number(p.precio_mayorista) > 0) return "mayorista";
  return "minorista";
}

/** Mensaje para el usuario si un precio de lista supera al de venta; null si está bien. */
export function errorPreciosLista(venta: number, mayorista?: number | null, distribuidor?: number | null): string | null {
  const v = Number(venta) || 0;
  if (Number(mayorista) > 0 && Number(mayorista) > v) return "El precio mayorista no puede ser mayor al precio de venta.";
  if (Number(distribuidor) > 0 && Number(distribuidor) > v) return "El precio distribuidor no puede ser mayor al precio de venta.";
  return null;
}

/** El distribuidor se aplica desde MÁS unidades que el mayorista (si no, el mayorista nunca se usaría). */
export function errorCantidadesLista(p: Minimos & Precios): string | null {
  if (!(Number(p.precio_mayorista) > 0 && Number(p.precio_distribuidor) > 0)) return null; // solo si usa las dos listas
  return cantidadDistribuidor(p) > cantidadMayorista(p) ? null : "El precio distribuidor tiene que aplicarse desde más unidades que el mayorista.";
}
