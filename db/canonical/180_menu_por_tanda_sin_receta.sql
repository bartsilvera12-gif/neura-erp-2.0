-- =============================================================================
-- MENÚ POR TANDA: LA CAJA DECÍA "SIN RECETA" (180). Va después de 73, 77 y 168.
--
-- Síntoma: se carga la receta de un plato (por ejemplo "Pizza"), Inventario › Recetas lo muestra
-- "Completa", pero en la Caja el producto sale con el cartel "Sin receta" y no deja cobrar
-- ("No tiene receta: cargala en Inventario › Recetas").
--
-- Causa: si la receta está marcada "Se fabrica por tanda" (receta 168), tiene_receta() devuelve
-- false a propósito (ese plato lleva stock propio y no se explota al vender). La 168 arregló la
-- guarda de crear_venta, pero quedaron mirando tiene_receta():
--   · productos_pos (73)            → sin_receta = true y stock = 0 porciones (cartel y bloqueo).
--   · stock_faltante (73)           → rechaza el ítem en mesas / mostrador / caja.
--   · pedido_mostrador_guardar (77) → misma guarda.
-- Recetas (97) ya usaba receta_existe(), de ahí que una pantalla diga "Completa" y la otra no.
--
-- Arreglo: las guardas pasan a receta_existe() (tiene receta en cualquier modo) y el catálogo de la
-- caja trata al Menú por tanda como lo que es: un producto con stock propio en el depósito.
-- Un Menú SIN receta de ningún tipo sigue bloqueado igual que antes.
--
-- IDEMPOTENTE (el parche de pedido_mostrador_guardar no hace nada si ya está puesto).
-- create or replace preserva grants.
-- =============================================================================
\set ON_ERROR_STOP on
begin;
set search_path to :"schema", public;

-- ── Catálogo de la caja (redefinido desde la 73) ──
create or replace function :"schema".productos_pos(p_solo_nombre boolean DEFAULT false, p_deposito uuid DEFAULT NULL::uuid)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO :"schema", 'public'
AS $function$
declare
  v_emp uuid := empresa_actual();
  v_dep uuid;
  v_prod json;
  v_venc json;
begin
  if v_emp is null then return json_build_object('productos', '[]'::json, 'vencidos', '[]'::json); end if;
  if coalesce(p_solo_nombre, false) then
    select coalesce(json_agg(r), '[]'::json) into v_prod from (
      select p.nombre from productos p
       where p.empresa_id = v_emp and p.activo and p.es_vendible and p.tipo_producto <> 'materia_prima'
       order by p.nombre, p.id) r;
    return json_build_object('productos', v_prod, 'vencidos', '[]'::json);
  end if;
  if p_deposito is not null then
    select id into v_dep from depositos where id = p_deposito and empresa_id = v_emp;
    if v_dep is null then raise exception 'Depósito no encontrado'; end if;
  else
    v_dep := deposito_por_defecto(v_emp, (select u.sucursal_id from usuarios u where u.auth_user_id = auth.uid() and u.activo limit 1));
  end if;
  -- 72: un plato (Menú) viene con controla_stock = true y stock_actual = porciones posibles en
  -- este depósito (0 sin receta: sin_receta = true). Si no consume nada con stock, sin control.
  -- 73: `mods` = sus modificadores (quitar / extras con lo que alcanza / opciones), null si no tiene.
  -- 180: un Menú "por tanda" (receta 168) lleva stock propio: va por sd.cantidad como cualquier
  -- producto, no por porciones, y sin_receta mira receta_existe() (tiene_receta() excluye el por tanda).
  select coalesce(json_agg(r), '[]'::json) into v_prod from (
    select p.id, p.nombre, p.sku, p.codigo_barras, p.precio_venta, p.precio_mayorista, p.precio_distribuidor,
           p.descuento_pct,
           case when p.tipo_producto = 'menu' and not coalesce(rt.tanda, false) then coalesce(pp.porciones, 0) else coalesce(sd.cantidad, 0) end as stock_actual,
           case when p.tipo_producto = 'menu' and not coalesce(rt.tanda, false) then coalesce(pp.porciones, 0) else p.stock_actual end as stock_total,
           p.unidad_medida, p.tipo_iva,
           case when p.tipo_producto = 'menu' and not coalesce(rt.tanda, false) then pp.porciones is not null else p.controla_stock end as controla_stock,
           p.imagen_url, p.tipo_producto,
           (p.tipo_producto = 'menu' and not receta_existe(p.id)) as sin_receta,
           case when p.tipo_producto = 'menu' then plato_mods_catalogo(p.id, v_dep) end as mods
      from productos p
      left join stock_depositos sd on sd.producto_id = p.id and sd.deposito_id = v_dep
      left join lateral (select receta_por_tanda(p.id) as tanda) rt on p.tipo_producto = 'menu'
      left join lateral (select plato_porciones(p.id, v_dep) as porciones) pp
             on p.tipo_producto = 'menu' and not coalesce(rt.tanda, false)
     where p.empresa_id = v_emp and p.activo and p.es_vendible and p.tipo_producto <> 'materia_prima'
     order by p.nombre, p.id) r;
  select coalesce(json_agg(v), '[]'::json) into v_venc from (
    select l.producto_id, sum(l.cantidad) as vencido
      from lotes l
     where l.empresa_id = v_emp and l.deposito_id = v_dep and l.cantidad > 0
       and l.vencimiento < (now() at time zone 'America/Asuncion')::date
     group by l.producto_id) v;
  return json_build_object('productos', v_prod, 'vencidos', v_venc, 'deposito_id', v_dep);
end;
$function$;

-- ── Lo que falta para vender/pedir (redefinido desde la 73) ──
create or replace function :"schema".stock_faltante(p_deposito uuid, p_items jsonb, p_reserva jsonb default '{}'::jsonb)
returns text language plpgsql stable security definer set search_path = :"schema", public as $fn$
declare
  r record;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' then return null; end if;
  select p.nombre, p.tipo_producto into r
    from jsonb_array_elements(p_items) e join productos p on p.id = (e->>'producto_id')::uuid
   -- 180: receta_existe(), no tiene_receta(): un Menú por tanda SÍ tiene receta (lleva stock propio,
   -- y lo que falte lo informa la consulta de abajo contra su propio stock).
   where p.tipo_producto = 'materia_prima' or (p.tipo_producto = 'menu' and not receta_existe(p.id))
   limit 1;
  if found then
    if r.tipo_producto = 'materia_prima' then
      return format('"%s" es materia prima: no se vende (se usa en las recetas)', r.nombre);
    end if;
    return format('"%s" no tiene receta: cargala en Inventario › Recetas para poder venderlo', r.nombre);
  end if;

  select i.nombre as insumo, i.unidad_medida as unidad, x.cant, x.platos, x.de_receta,
         coalesce(sd.cantidad, 0) as hay,
         coalesce((coalesce(p_reserva, '{}'::jsonb) ->> x.producto_id::text)::numeric, 0) as reservado
    into r
    from (
      select n.producto_id, sum(n.cantidad) as cant,
             string_agg(distinct pp.nombre, ', ') filter (where pp.id <> n.producto_id) as platos,
             bool_or(pp.id <> n.producto_id) as de_receta
        from jsonb_array_elements(p_items) e
        join productos pp on pp.id = (e->>'producto_id')::uuid
        cross join lateral necesidad_mods(pp.id, (e->>'cantidad')::numeric, e->'mods') n  -- 73
       group by n.producto_id
    ) x
    join productos i on i.id = x.producto_id
    left join stock_depositos sd on sd.producto_id = x.producto_id and sd.deposito_id = p_deposito
   where coalesce(sd.cantidad, 0) - coalesce((coalesce(p_reserva, '{}'::jsonb) ->> x.producto_id::text)::numeric, 0) < x.cant
   order by i.nombre
   limit 1;
  if not found then return null; end if;
  if r.reservado > 0 then
    return format('Falta %s%s: hay %s libres (%s ya reservados en mesas abiertas), se necesitan %s',
      r.insumo, case when r.de_receta then ' para ' || r.platos else '' end,
      cant_texto(greatest(r.hay - r.reservado, 0), r.unidad), cant_texto(r.reservado, r.unidad), cant_texto(r.cant, r.unidad));
  end if;
  return format('Falta %s%s: hay %s, se necesitan %s',
    r.insumo, case when r.de_receta then ' para ' || r.platos else '' end,
    cant_texto(greatest(r.hay, 0), r.unidad), cant_texto(r.cant, r.unidad));
end;
$fn$;

-- ── pedido_mostrador_guardar (77): misma guarda, parche sobre la función viva ──
do $patch180$
declare
  v_def text;
  v_new text;
  v_viejo text := 'if prod.tipo_producto = ''menu'' and not tiene_receta(prod.id) then';
  v_nuevo text := 'if prod.tipo_producto = ''menu'' and not receta_existe(prod.id) then';
begin
  select pg_get_functiondef(p.oid) into v_def
    from pg_proc p
   where p.pronamespace = current_schema()::regnamespace
     and p.proname = 'pedido_mostrador_guardar'
   limit 1;
  if v_def is null then
    -- Cliente sin la receta 77 (no usa pedidos de mostrador): no hay nada que parchar.
    raise notice 'Receta 180: este cliente no tiene pedido_mostrador_guardar, se saltea';
  elsif position(v_nuevo in v_def) > 0 then
    null;  -- ya parchada (la receta se puede volver a correr)
  else
    v_new := replace(v_def, v_viejo, v_nuevo);
    if v_new = v_def then
      raise exception 'Receta 180: pedido_mostrador_guardar sin la guarda de Menú esperada';
    end if;
    execute v_new;  -- create or replace: conserva grants y la firma
  end if;
end;
$patch180$;

commit;

notify pgrst, 'reload schema';
