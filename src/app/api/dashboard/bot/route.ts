/**
 * Inicio › Ventas del bot de WhatsApp (solo con el bot vendedor activo).
 *   GET /api/dashboard/bot → { panel: PanelBot | null }
 */
import { withTenant } from "@/lib/api/with-tenant";
import { ok, fail } from "@/lib/api/responses";
import { panelBot } from "@/lib/bot-vendedor/panel";

export const dynamic = "force-dynamic";

export const GET = withTenant(
  async (ctx) => {
    try {
      return ok({ panel: await panelBot(ctx.empresaId) }, { headers: { "Cache-Control": "no-store" } });
    } catch (e) {
      console.error("[dashboard bot]", (e as Error).message);
      return fail("No se pudo armar el panel del bot", 400);
    }
  },
  { permiso: "ver_reportes_financieros" },
);
