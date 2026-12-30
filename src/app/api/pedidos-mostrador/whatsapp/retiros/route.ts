/**
 * Retiros del delivery (receta 206) — Caja › Retiros del delivery.
 *   GET ?desde=YYYY-MM-DD&hasta=YYYY-MM-DD[&repartidor=] → { dias, movimientos, repartidores, falta_receta }
 *   POST { repartidor_id, tipo: retiro|devolucion|encomienda|ajuste, cantidad, nota?, fecha? } → anota un movimiento
 *   DELETE ?id= → borra un movimiento cargado por error
 */
import { z } from "zod";
import { withTenant } from "@/lib/api/with-tenant";
import { ok, ERR } from "@/lib/api/responses";
import { anotarRetiro, borrarRetiro, diaPY, resumenRetiros } from "@/lib/entregas/retiros";
import { listarRepartidores } from "@/lib/entregas/rutas";

export const dynamic = "force-dynamic";
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

export const GET = withTenant(async (ctx, req) => {
  const u = new URL(req.url);
  const hasta = FECHA.test(u.searchParams.get("hasta") ?? "") ? u.searchParams.get("hasta")! : diaPY();
  const desde = FECHA.test(u.searchParams.get("desde") ?? "") ? u.searchParams.get("desde")! : hasta;
  if (desde > hasta) return ERR.invalid("La fecha desde es posterior a hasta");
  const [r, repartidores] = await Promise.all([resumenRetiros(ctx.empresaId, desde, hasta, u.searchParams.get("repartidor") || null), listarRepartidores(ctx.empresaId)]);
  return ok(
    { dias: r?.dias ?? [], movimientos: r?.movimientos ?? [], repartidores: repartidores.map((x) => ({ id: x.id, nombre: x.nombre })), falta_receta: !r, desde, hasta },
    { headers: { "Cache-Control": "no-store" } },
  );
}, { permiso: "pedidos_mostrador" });

const cuerpo = z.object({
  repartidor_id: z.string().uuid(),
  tipo: z.enum(["retiro", "devolucion", "encomienda", "ajuste"]),
  cantidad: z.number().int().min(-10000).max(10000).refine((n) => n !== 0, "La cantidad no puede ser 0"),
  nota: z.string().trim().max(300).nullish(),
  fecha: z.string().regex(FECHA).nullish(),
});

export const POST = withTenant(async (ctx, _req, input) => {
  const fallo = await anotarRetiro({
    empresaId: ctx.empresaId, repartidorId: input.repartidor_id, tipo: input.tipo, cantidad: input.cantidad, nota: input.nota ?? null,
    fecha: input.fecha ?? null, origen: "erp", usuarioId: ctx.usuarioId, usuarioNombre: ctx.nombre,
  });
  return fallo ? ERR.invalid(fallo) : ok({ guardado: true });
}, { permiso: "pedidos_mostrador", body: cuerpo });

export const DELETE = withTenant(async (ctx, req) => {
  const id = new URL(req.url).searchParams.get("id") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(id)) return ERR.invalid("Movimiento inválido");
  const fallo = await borrarRetiro(ctx.empresaId, id);
  return fallo ? ERR.server() : ok({ borrado: true });
}, { permiso: "pedidos_mostrador" });
