/**
 * Puntos de partida de las hojas de ruta (receta 203) — Caja › Pedidos de WhatsApp › Mandar a reparto.
 *   GET                                   → { partidas } (la predeterminada primero)
 *   POST { nombre, ubicacion, predeterminada? } → guarda uno; ubicacion = coordenadas ("-25.33,-57.57")
 *                                           o un link de Google Maps
 *   DELETE ?id=                           → lo borra
 */
import { z } from "zod";
import { withTenant } from "@/lib/api/with-tenant";
import { ok, fail } from "@/lib/api/responses";
import { UUID_RE } from "@/modules/inventario/server/ids";
import { borrarPartida, coordenadas, guardarPartida, listarPartidas } from "@/lib/entregas/rutas";
import { linkDeMaps, ubicacionDeLinkMaps } from "@/lib/bot-vendedor/geo";

export const dynamic = "force-dynamic";

export const GET = withTenant(async (ctx) => ok({ partidas: await listarPartidas(ctx.empresaId) }, { headers: { "Cache-Control": "no-store" } }), { permiso: "pedidos_mostrador" });

const cuerpo = z.object({ nombre: z.string().trim().min(1, "Poné un nombre").max(60), ubicacion: z.string().trim().min(3).max(500), predeterminada: z.boolean().default(false) });

export const POST = withTenant(
  async (ctx, _req, input) => {
    let c = coordenadas(input.ubicacion);
    const link = linkDeMaps(input.ubicacion);
    if (!c && link) {
      const r = await ubicacionDeLinkMaps(link);
      c = r ? coordenadas(r.ubicacion) : null;
    }
    if (!c) return fail("No se pudo leer la ubicación: pegá el link de Google Maps o las coordenadas (ej. -25.33, -57.57)", 400);
    const r = await guardarPartida(ctx.empresaId, { nombre: input.nombre, lat: c[0], lng: c[1], predeterminada: input.predeterminada });
    if (typeof r === "string") return fail(r, 409);
    return ok({ partida: r });
  },
  { permiso: "pedidos_mostrador", body: cuerpo },
);

export const DELETE = withTenant(
  async (ctx, req) => {
    const id = new URL(req.url).searchParams.get("id");
    if (!id || !UUID_RE.test(id)) return fail("Id inválido", 400);
    await borrarPartida(ctx.empresaId, id);
    return ok({ borrado: true });
  },
  { permiso: "pedidos_mostrador" },
);
