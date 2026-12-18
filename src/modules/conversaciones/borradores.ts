/**
 * Borrador del Composer por conversación (en memoria, por pestaña). Vive aparte para que otras
 * pantallas puedan dejar un texto listo antes de abrir el chat (receta 194: los botones de
 * WhatsApp del reparto) sin cargar el Composer entero.
 */
export const borradores = new Map<string, string>();

export function ponerBorrador(conversacionId: string, texto: string) {
  if (texto.trim()) borradores.set(conversacionId, texto);
}
