/**
 * Encabezado de los avisos internos de venta (receta 205). Salen desde el número del bot hacia el equipo
 * y el puente los devuelve como "escrito desde el celular": con esta marca el webhook los descarta, para
 * que no aparezcan como chat en Omnicanal ni pongan al bot en modo humano.
 */
export const MARCA_AVISO_VENTA = "🎉 *Venta confirmada*";
export const esAvisoDeVenta = (t: string | null | undefined) => !!t && t.startsWith(MARCA_AVISO_VENTA);

/** Nota que deja "Mandar a bot" en el hilo: lo que escribió una persona antes de esta nota ya no calla al bot. */
export const MARCA_DEVUELTO_AL_BOT = "🤖 Devuelto al bot";
