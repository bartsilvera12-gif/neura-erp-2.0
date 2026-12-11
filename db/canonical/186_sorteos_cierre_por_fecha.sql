-- =============================================================================
-- 186 — Sorteos: las ventas cierran solas al llegar la fecha del sorteo. Va después de 123.
--
-- Pasada la fecha y hora del sorteo (sorteos.fecha_sorteo), sorteo_orden_registrar no toma compras
-- nuevas de NINGÚN canal (manual, vendedor, web, WhatsApp). No hace falta un proceso programado: la
-- regla está en la única función que vende.
--
-- Lo que ya se compró sigue su curso: una compra que esperaba el pago puede mandar el comprobante y
-- se puede confirmar, para que nadie que pagó a tiempo quede afuera. Sin fecha cargada, no cierra.
--
-- Aditivo e IDEMPOTENTE.
-- =============================================================================
begin;
set local search_path to :"schema", public;

do $do$
declare
  v_def text;
  v_ancla text := $a$  if s.estado <> 'activo' then raise exception 'El sorteo "%" no está a la venta (%)', s.nombre, s.estado; end if;$a$;
begin
  v_def := pg_get_functiondef('sorteo_orden_registrar(uuid,jsonb)'::regprocedure);
  -- La marca dice 184 (su número en el primer cliente): no cambiarla, así no se aplica dos veces.
  if position('-- 184: cierre por fecha' in v_def) = 0 then
    if position(v_ancla in v_def) = 0 then raise exception 'Receta 186: sorteo_orden_registrar no tiene el patrón esperado'; end if;
    execute replace(v_def, v_ancla, v_ancla || $b$
  if s.fecha_sorteo is not null and now() >= s.fecha_sorteo then -- 184: cierre por fecha
    raise exception 'Las ventas del sorteo "%" ya cerraron: el sorteo es el %', s.nombre,
      to_char(s.fecha_sorteo at time zone 'America/Asuncion', 'DD/MM/YYYY "a las" HH24:MI');
  end if;$b$);
  end if;
end;
$do$;

notify pgrst, 'reload schema';
commit;
