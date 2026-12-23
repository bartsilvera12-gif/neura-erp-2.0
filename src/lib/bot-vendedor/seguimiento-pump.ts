/**
 * Pump del seguimiento automático del bot vendedor (receta 200): cada 5 minutos, dentro del mismo
 * proceso del servidor (no hay cron aparte). Lo arranca src/instrumentation.ts una vez por proceso.
 * Se apaga con BOT_SEGUIMIENTO=off (por ejemplo, en desarrollo).
 */
import { correrSeguimientos, rescatarSinRespuesta } from "@/lib/bot-vendedor/bot";
import { cerrarMasTardeVencidas } from "@/lib/entregas/rutas";

const CADA_MS = 5 * 60_000;
let arrancado = false;

export function seguimientoHabilitado(): boolean {
  const v = process.env.BOT_SEGUIMIENTO?.trim().toLowerCase();
  if (v === "off" || v === "0" || v === "false") return false;
  // En desarrollo solo si se pide explícito (no le escribe a clientes reales desde una compu).
  return process.env.NODE_ENV === "production" || v === "on";
}

export function arrancarSeguimiento(): void {
  if (arrancado || !seguimientoHabilitado()) return;
  arrancado = true;
  const pasada = async () => {
    try {
      // Primero los que quedaron sin respuesta (un deploy corta la respuesta que se estaba armando).
      const rescatados = await rescatarSinRespuesta();
      if (rescatados) console.info(`[bot-rescate] ${rescatados} chats contestados`);
      // Entregas "Más tarde" que nadie resolvió en el día (desde las 19 h).
      const vencidas = await cerrarMasTardeVencidas().catch(() => 0);
      if (vencidas) console.info(`[entregas] ${vencidas} "Más tarde" pasaron a no entregadas`);
      const r = await correrSeguimientos();
      if (r.enviados || r.perdidos) console.info(`[bot-seguimiento] ${r.enviados} enviados · ${r.perdidos} a Perdido`);
    } catch (e) {
      console.error("[bot-seguimiento]", (e as Error).message);
    }
  };
  // Primera pasada a los 40 s de arrancar (que el servidor termine de levantar), después cada 5 min.
  setTimeout(() => { void pasada(); setInterval(() => void pasada(), CADA_MS); }, 40_000);
  console.info("[bot-seguimiento] activo (cada 5 min)");
}
