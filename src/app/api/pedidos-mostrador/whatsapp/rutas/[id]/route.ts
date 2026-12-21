/**
 * Una hoja de ruta (receta 196).
 *   POST { accion: "anular" } → lo que no salió vuelve a "Por preparar"; lo que iba en camino queda no entregado.
 */
import { z } from "zod";
import { withTenant } from "@/lib/api/with-tenant";
import { ok, fail } from "@/lib/api/responses";
import { UUID_RE, idDeRuta } from "@/modules/inventario/server/ids";
import { anularRuta } from "@/lib/entregas/rutas";

const cuerpo = z.object({ accion: z.literal("anular") });

export const POST = withTenant(
  async (ctx, req) => {
    const id = idDeRuta(req.url, "rutas");
    if (!id || !UUID_RE.test(id)) return fail("Ruta inválida", 400);
    const error = await anularRuta(ctx.empresaId, id);
    return error ? fail(error, 409) : ok({ anulada: true });
  },
  { permiso: "pedidos_mostrador", body: cuerpo },
);
