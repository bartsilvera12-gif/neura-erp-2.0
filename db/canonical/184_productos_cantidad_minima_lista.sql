-- =============================================================================
-- Productos: desde cuántas unidades se aplica el precio mayorista y el distribuidor
-- (QA del ERP local, 10-dic-2026). Antes estaba fijo en la Caja (10 y 20 unidades).
-- productos.cantidad_minima_mayorista ya existía (receta 10) sin usarse; se suma la del
-- distribuidor. NULL = la regla de siempre (10 y 20). La Caja elige la lista con estos datos;
-- la venta sigue validando el precio contra la lista en la base, como antes.
-- IDEMPOTENTE.
-- =============================================================================

begin;
set local search_path to :"schema", public;

alter table :"schema".productos
  add column if not exists cantidad_minima_mayorista numeric,
  add column if not exists cantidad_minima_distribuidor numeric;

-- La receta 112 dio permiso de escritura en productos COLUMNA POR COLUMNA (todo menos el stock):
-- una columna nueva nace sin permiso y el alta del producto daba "permiso denegado".
grant insert (cantidad_minima_mayorista, cantidad_minima_distribuidor),
      update (cantidad_minima_mayorista, cantidad_minima_distribuidor)
   on :"schema".productos to authenticated;

-- El catálogo de la Caja (productos_pos, última versión en la 180) tiene que traer las dos
-- cantidades: la Caja elige la lista con ellas. Se le suman en su lugar, sin redefinirla entera.
do $do$
declare
  v_def text := pg_get_functiondef('productos_pos(boolean,uuid)'::regprocedure);
  v_marca text := 'p.precio_mayorista, p.precio_distribuidor,';
begin
  if position('cantidad_minima_distribuidor' in v_def) = 0 then
    if position(v_marca in v_def) = 0 then raise exception 'Receta 184: productos_pos no tiene el patrón esperado'; end if;
    execute replace(v_def, v_marca, v_marca || ' p.cantidad_minima_mayorista, p.cantidad_minima_distribuidor,');
  end if;
end;
$do$;

commit;

notify pgrst, 'reload schema';
