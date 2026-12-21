/**
 * Next.js instrumentation: corre una vez al arrancar el proceso del servidor.
 * Arranca las tareas periódicas del servidor (no hay cron aparte):
 *   - seguimiento automático del bot vendedor por etapa del embudo (receta 200), cada 5 min.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { arrancarSeguimiento } = await import("@/lib/bot-vendedor/seguimiento-pump");
  arrancarSeguimiento();
}
