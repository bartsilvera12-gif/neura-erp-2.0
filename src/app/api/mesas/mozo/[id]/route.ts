/**
 * Receta 179: la carta de una mesa y la carga del pedido por el mozo (/caja/mesas/cargar).
 *   GET  /api/mesas/mozo/<mesaId>  → la misma carta que ve el cliente en el QR (con modificadores)
 *   POST /api/mesas/mozo/<mesaId>  { items: [{ producto_id, cantidad, nota?, mods? }], nota?, nombre?, aceptar? }
 *        → { numero, total, mesa, aceptado, aviso }
 * Todo lo valida la base (mesa_pedido_mozo_crear → mesa_pedido_publico_crear): permiso
 * "Atender pedidos de mesas", sucursal del perfil, precios, stock y modificadores. Con `aceptar`
 * (lo normal) el pedido pasa a la cocina en el acto; si el stock no alcanza queda en "Nuevos"
 * y vuelve el motivo en `aviso`.
 */
import { z } from "zod";
import { withTenant } from "@/lib/api/with-tenant";
import { ok, ERR } from "@/lib/api/responses";
import { falloRpc } from "@/modules/inventario/server/rpc";
import { UUID_RE, idDeRuta, idInvalido, faltaFuncion } from "@/modules/inventario/server/ids";

const SIN_CACHE = { "Cache-Control": "no-store" };
const sinReceta = () => ERR.invalid("Falta aplicar la receta 179 en la base de este cliente.");

export const GET = withTenant(
  async (ctx, req) => {
    const id = idDeRuta(req.url, "mozo");
    if (!id || !UUID_RE.test(id)) return idInvalido("mesa");
    const { data, error } = await ctx.db.rpc("mesa_menu_mozo", { p_mesa_id: id });
    if (error) return faltaFuncion(error) ? sinReceta() : falloRpc(error);
    if (!data) return ERR.invalid("Mesa no encontrada");
    return ok(data, { headers: SIN_CACHE });
  },
  { permiso: "pedidos_mesas" },
);

const cuerpo = z.object({
  items: z
    .array(
      z.object({
        producto_id: z.string().uuid(),
        cantidad: z.coerce.number().int("La cantidad va en unidades enteras").min(1).max(50, "Hasta 50 unidades por producto"),
        nota: z.string().trim().max(200).nullish(),
        // Receta 73: la base valida que sean del plato y pone los precios.
        mods: z
          .object({
            quitar: z.array(z.string().uuid()).max(30).default([]),
            extras: z.array(z.object({ extra_id: z.string().uuid(), cantidad: z.coerce.number().int().min(1).max(20) })).max(30).default([]),
            opciones: z.array(z.string().uuid()).max(40).default([]),
          })
          .nullish(),
      }),
    )
    .min(1, "Agregá al menos un producto")
    .max(30, "Son demasiados productos en un solo pedido (hasta 30)"),
  nota: z.string().trim().max(500, "La nota es muy larga").nullish(),
  nombre: z.string().trim().max(60, "El nombre es muy largo").nullish(),
  /** false = dejarlo en "Nuevos" para que la caja lo acepte (por defecto va derecho a la cocina). */
  aceptar: z.boolean().default(true),
});

export const POST = withTenant(
  async (ctx, req, input) => {
    const id = idDeRuta(req.url, "mozo");
    if (!id || !UUID_RE.test(id)) return idInvalido("mesa");
    const { data, error } = await ctx.db.rpc("mesa_pedido_mozo_crear", {
      p_mesa_id: id,
      p_items: input.items.map((i) => ({
        producto_id: i.producto_id,
        cantidad: i.cantidad,
        nota: i.nota || null,
        ...(i.mods ? { mods: i.mods } : {}),
      })),
      p_nota: input.nota || null,
      p_nombre: input.nombre || null,
      p_aceptar: input.aceptar,
    });
    if (error) return faltaFuncion(error) ? sinReceta() : falloRpc(error);
    if (!data) return ERR.server();
    return ok(data, { status: 201, headers: SIN_CACHE });
  },
  { permiso: "pedidos_mesas", body: cuerpo },
);
