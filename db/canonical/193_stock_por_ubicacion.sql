-- =============================================================================
-- 193 · STOCK POR PASILLO / ESTANTE y traslados entre ellos. Va después de la 192.
--
-- Pedido (2026-12-18): tocar un estante y ver qué tiene adentro; trasladar entre estantes.
--   · stock_depositos sigue siendo EL stock (lo que vende la caja, compras, ajustes, traslados
--     entre depósitos: nada de eso cambia). stock_ubicaciones dice cuánto de ese stock está en
--     cada pasillo o estante. Lo que no está en ninguno queda "Sin ubicar".
--       sin ubicar = stock_depositos.cantidad − Σ stock_ubicaciones del producto en el depósito
--   · Lo que entra al depósito (compras, ajustes, traslados) entra "Sin ubicar"; se acomoda con
--     un traslado de ubicación (Sin ubicar → Estante 3).
--   · Lo que sale del depósito sale primero de "Sin ubicar"; si no alcanza, el trigger lo
--     descuenta de los estantes (el que tiene menos primero) y deja el movimiento anotado.
--   · trasladar_ubicacion: mueve cantidades entre Sin ubicar / pasillos / estantes del mismo
--     depósito, con número TU-000001 e historial (movimientos_ubicacion).
--   · guardar_ubicacion: no deja desactivar un pasillo o estante con mercadería adentro.
-- IDEMPOTENTE.
-- =============================================================================
\set ON_ERROR_STOP on
begin;
set search_path to :"schema", public;

create table if not exists :"schema".stock_ubicaciones (
  empresa_id uuid not null references :"schema".empresas(id) on delete cascade,
  producto_id uuid not null references :"schema".productos(id) on delete cascade,
  ubicacion_id uuid not null references :"schema".ubicaciones(id) on delete restrict,
  deposito_id uuid not null references :"schema".depositos(id) on delete restrict,
  cantidad numeric not null default 0,
  updated_at timestamptz not null default now(),
  primary key (producto_id, ubicacion_id),
  constraint chk_stock_ubicacion_no_negativo check (cantidad >= 0)
);
create index if not exists stock_ubicaciones_ubicacion_idx on :"schema".stock_ubicaciones (ubicacion_id);
create index if not exists stock_ubicaciones_prod_dep_idx on :"schema".stock_ubicaciones (producto_id, deposito_id);

create table if not exists :"schema".movimientos_ubicacion (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references :"schema".empresas(id) on delete cascade,
  numero text,                     -- TU-000001 (traslado); null en el descuento automático
  producto_id uuid not null references :"schema".productos(id) on delete cascade,
  deposito_id uuid not null references :"schema".depositos(id) on delete restrict,
  desde_id uuid references :"schema".ubicaciones(id) on delete restrict,  -- null = Sin ubicar
  hacia_id uuid references :"schema".ubicaciones(id) on delete restrict,  -- null = Sin ubicar / salió del depósito
  cantidad numeric not null check (cantidad > 0),
  origen text not null check (origen in ('traslado', 'salida_deposito')),
  motivo text,
  created_by uuid,
  usuario_nombre text,
  created_at timestamptz not null default now()
);
create index if not exists movubic_deposito_idx on :"schema".movimientos_ubicacion (deposito_id, created_at desc);
create index if not exists movubic_producto_idx on :"schema".movimientos_ubicacion (producto_id, created_at desc);

alter table :"schema".stock_ubicaciones enable row level security;
alter table :"schema".stock_ubicaciones force row level security;
drop policy if exists stock_ubicaciones_lectura on :"schema".stock_ubicaciones;
create policy stock_ubicaciones_lectura on :"schema".stock_ubicaciones for select to authenticated using (empresa_id = :"schema".empresa_actual());
revoke all on :"schema".stock_ubicaciones from anon, authenticated;
grant select on :"schema".stock_ubicaciones to authenticated;
grant all on :"schema".stock_ubicaciones to service_role;

alter table :"schema".movimientos_ubicacion enable row level security;
alter table :"schema".movimientos_ubicacion force row level security;
drop policy if exists movimientos_ubicacion_lectura on :"schema".movimientos_ubicacion;
create policy movimientos_ubicacion_lectura on :"schema".movimientos_ubicacion for select to authenticated using (empresa_id = :"schema".empresa_actual());
revoke all on :"schema".movimientos_ubicacion from anon, authenticated;
grant select on :"schema".movimientos_ubicacion to authenticated;
grant all on :"schema".movimientos_ubicacion to service_role;

-- -----------------------------------------------------------------------------
-- Salida del depósito: si lo que queda no alcanza para lo ubicado, se descuenta de los estantes.
-- Corre después de cada cambio de stock_depositos (ya con la fila bloqueada por inv_mover).
-- -----------------------------------------------------------------------------
create or replace function :"schema".tg_stock_ubicaciones_ajustar()
returns trigger language plpgsql security definer set search_path = :"schema", public as $fn$
declare
  v_ubicado numeric;
  v_sobra numeric;
  r record;
  v_saca numeric;
begin
  if tg_op = 'UPDATE' and new.cantidad >= old.cantidad then return null; end if;
  select coalesce(sum(su.cantidad), 0) into v_ubicado from stock_ubicaciones su
   where su.producto_id = new.producto_id and su.deposito_id = new.deposito_id;
  v_sobra := v_ubicado - new.cantidad;
  if v_sobra <= 0 then return null; end if;
  for r in select su.ubicacion_id, su.cantidad from stock_ubicaciones su
            where su.producto_id = new.producto_id and su.deposito_id = new.deposito_id and su.cantidad > 0
            order by su.cantidad, su.updated_at for update loop
    exit when v_sobra <= 0;
    v_saca := least(r.cantidad, v_sobra);
    update stock_ubicaciones set cantidad = cantidad - v_saca, updated_at = now()
     where producto_id = new.producto_id and ubicacion_id = r.ubicacion_id;
    insert into movimientos_ubicacion (empresa_id, producto_id, deposito_id, desde_id, hacia_id, cantidad, origen, motivo)
      values (new.empresa_id, new.producto_id, new.deposito_id, r.ubicacion_id, null, v_saca, 'salida_deposito',
              'Salió del depósito (venta, traslado, ajuste…)');
    v_sobra := v_sobra - v_saca;
  end loop;
  return null;
end;
$fn$;
drop trigger if exists trg_stock_ubicaciones_ajustar on :"schema".stock_depositos;
create trigger trg_stock_ubicaciones_ajustar
  after update of cantidad on :"schema".stock_depositos
  for each row execute function :"schema".tg_stock_ubicaciones_ajustar();

-- -----------------------------------------------------------------------------
-- Pasillos y estantes con lo que tienen + lo "Sin ubicar" de cada depósito.
--   → { ubicaciones: [{ id, deposito_id, parent_id, nombre, activo, unidades, productos }],
--       sin_ubicar: [{ deposito_id, unidades, productos }] }
-- (unidades/productos de un pasillo = lo suyo, sin contar sus estantes)
-- -----------------------------------------------------------------------------
create or replace function :"schema".ubicaciones_listado()
returns jsonb language plpgsql stable security definer set search_path = :"schema", public as $fn$
declare
  s record;
begin
  select * into s from inv_sesion();
  return jsonb_build_object(
    'ubicaciones', coalesce((select jsonb_agg(jsonb_build_object(
        'id', u.id, 'deposito_id', u.deposito_id, 'parent_id', u.parent_id, 'nombre', u.nombre, 'activo', u.activo,
        'unidades', coalesce(t.unidades, 0), 'productos', coalesce(t.productos, 0)) order by u.created_at, u.nombre)
      from ubicaciones u
      left join (select ubicacion_id, sum(cantidad) unidades, count(*) filter (where cantidad > 0) productos
                   from stock_ubicaciones where empresa_id = s.s_empresa group by ubicacion_id) t on t.ubicacion_id = u.id
     where u.empresa_id = s.s_empresa), '[]'::jsonb),
    'sin_ubicar', coalesce((select jsonb_agg(jsonb_build_object('deposito_id', x.deposito_id, 'unidades', x.unidades, 'productos', x.productos))
      from (select sd.deposito_id, sum(sd.cantidad - coalesce(ub.c, 0)) unidades,
                   count(*) filter (where sd.cantidad - coalesce(ub.c, 0) > 0) productos
              from stock_depositos sd
              left join (select producto_id, deposito_id, sum(cantidad) c from stock_ubicaciones
                          where empresa_id = s.s_empresa group by 1, 2) ub
                on ub.producto_id = sd.producto_id and ub.deposito_id = sd.deposito_id
             where sd.empresa_id = s.s_empresa
               and sd.deposito_id in (select distinct deposito_id from ubicaciones where empresa_id = s.s_empresa)
             group by sd.deposito_id) x), '[]'::jsonb));
end;
$fn$;

-- -----------------------------------------------------------------------------
-- Lo que hay en un lugar del depósito.
--   p_deposito + p_ubicacion null → "Sin ubicar" de ese depósito
--   p_ubicacion = pasillo → lo del pasillo y lo de cada uno de sus estantes
--   p_ubicacion = estante → lo del estante
--   → [{ producto_id, nombre, sku, ubicacion_id, ubicacion, cantidad, costo }]
-- -----------------------------------------------------------------------------
create or replace function :"schema".ubicacion_contenido(p_deposito uuid, p_ubicacion uuid default null)
returns jsonb language plpgsql stable security definer set search_path = :"schema", public as $fn$
declare
  s record;
  u record;
begin
  select * into s from inv_sesion();
  perform inv_deposito(s.s_empresa, p_deposito, false);
  if p_ubicacion is null then
    return coalesce((select jsonb_agg(jsonb_build_object(
        'producto_id', p.id, 'nombre', p.nombre, 'sku', p.sku, 'ubicacion_id', null, 'ubicacion', null,
        'cantidad', sd.cantidad - coalesce(ub.c, 0), 'costo', coalesce(p.costo_promedio, 0)) order by p.nombre)
      from stock_depositos sd
      join productos p on p.id = sd.producto_id
      left join (select producto_id, sum(cantidad) c from stock_ubicaciones where deposito_id = p_deposito group by 1) ub
        on ub.producto_id = sd.producto_id
     where sd.deposito_id = p_deposito and sd.empresa_id = s.s_empresa and sd.cantidad - coalesce(ub.c, 0) > 0), '[]'::jsonb);
  end if;
  select * into u from ubicaciones where id = p_ubicacion and empresa_id = s.s_empresa and deposito_id = p_deposito;
  if not found then raise exception 'Ubicación no encontrada'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'producto_id', p.id, 'nombre', p.nombre, 'sku', p.sku, 'ubicacion_id', x.id,
      'ubicacion', case when x.parent_id is null then 'Pasillo ' || x.nombre else 'Estante ' || x.nombre end,
      'cantidad', su.cantidad, 'costo', coalesce(p.costo_promedio, 0)) order by x.parent_id nulls first, x.created_at, p.nombre)
    from stock_ubicaciones su
    join ubicaciones x on x.id = su.ubicacion_id
    join productos p on p.id = su.producto_id
   where su.cantidad > 0 and (x.id = p_ubicacion or x.parent_id = p_ubicacion)), '[]'::jsonb);
end;
$fn$;

-- -----------------------------------------------------------------------------
-- Traslado de ubicación dentro de un depósito (ADMIN / SUPERVISOR).
--   { deposito_id, desde_id (null = Sin ubicar), hacia_id (null = Sin ubicar), motivo?,
--     items: [{ producto_id, cantidad }] } → { numero }
-- -----------------------------------------------------------------------------
create or replace function :"schema".trasladar_ubicacion(p jsonb)
returns jsonb language plpgsql security definer set search_path = :"schema", public as $fn$
declare
  s record;
  v_dep uuid := nullif(p->>'deposito_id', '')::uuid;
  v_desde uuid := nullif(p->>'desde_id', '')::uuid;
  v_hacia uuid := nullif(p->>'hacia_id', '')::uuid;
  v_motivo text := nullif(left(btrim(coalesce(p->>'motivo', '')), 200), '');
  v_numero text;
  it record;
  prod record;
  v_disp numeric;
  v_nom_desde text := 'Sin ubicar';
  n int := 0;
begin
  select * into s from inv_sesion(array['ADMIN', 'SUPERVISOR']);
  perform inv_deposito(s.s_empresa, v_dep, true);
  if v_desde is not distinct from v_hacia then raise exception 'Elegí un destino distinto del origen'; end if;
  if v_desde is not null then
    select case when parent_id is null then 'Pasillo ' else 'Estante ' end || nombre into v_nom_desde
      from ubicaciones where id = v_desde and empresa_id = s.s_empresa and deposito_id = v_dep;
    if not found then raise exception 'El origen no es de este depósito'; end if;
  end if;
  if v_hacia is not null and not exists (
    select 1 from ubicaciones where id = v_hacia and empresa_id = s.s_empresa and deposito_id = v_dep and activo) then
    raise exception 'El destino no es un pasillo o estante activo de este depósito';
  end if;
  if jsonb_typeof(p->'items') is distinct from 'array' or jsonb_array_length(p->'items') = 0 then
    raise exception 'Agregá al menos un producto';
  end if;

  v_numero := 'TU-' || lpad(inv_numero(s.s_empresa, 'traslado_ubicacion', 0)::text, 6, '0');

  for it in select (e->>'producto_id')::uuid producto_id, sum((e->>'cantidad')::numeric) cantidad
              from jsonb_array_elements(p->'items') e group by 1 order by 1 loop
    if it.cantidad is null or it.cantidad <= 0 then raise exception 'Las cantidades tienen que ser mayores a cero'; end if;
    select id, nombre into prod from productos where id = it.producto_id and empresa_id = s.s_empresa;
    if not found then raise exception 'Producto no encontrado'; end if;
    -- Primero el stock del depósito (mismo orden de bloqueo que las ventas).
    select sd.cantidad into v_disp from stock_depositos sd
     where sd.producto_id = it.producto_id and sd.deposito_id = v_dep for update;
    v_disp := coalesce(v_disp, 0);
    if v_desde is null then
      v_disp := v_disp - coalesce((select sum(cantidad) from stock_ubicaciones
                                    where producto_id = it.producto_id and deposito_id = v_dep), 0);
    else
      select su.cantidad into v_disp from stock_ubicaciones su
       where su.producto_id = it.producto_id and su.ubicacion_id = v_desde for update;
      v_disp := coalesce(v_disp, 0);
    end if;
    if v_disp < it.cantidad then
      raise exception 'No alcanza "%" en %: hay %, querés mover %', prod.nombre, v_nom_desde, trim_scale(v_disp), trim_scale(it.cantidad);
    end if;
    if v_desde is not null then
      update stock_ubicaciones set cantidad = cantidad - it.cantidad, updated_at = now()
       where producto_id = it.producto_id and ubicacion_id = v_desde;
    end if;
    if v_hacia is not null then
      insert into stock_ubicaciones (empresa_id, producto_id, ubicacion_id, deposito_id, cantidad)
        values (s.s_empresa, it.producto_id, v_hacia, v_dep, it.cantidad)
      on conflict (producto_id, ubicacion_id) do update set cantidad = stock_ubicaciones.cantidad + excluded.cantidad, updated_at = now();
    end if;
    insert into movimientos_ubicacion (empresa_id, numero, producto_id, deposito_id, desde_id, hacia_id, cantidad, origen, motivo, created_by, usuario_nombre)
      values (s.s_empresa, v_numero, it.producto_id, v_dep, v_desde, v_hacia, it.cantidad, 'traslado', v_motivo, s.s_usuario, s.s_nombre);
    n := n + 1;
  end loop;
  return jsonb_build_object('numero', v_numero, 'productos', n);
end;
$fn$;

-- -----------------------------------------------------------------------------
-- guardar_ubicacion (192) + no desactivar con mercadería adentro.
-- -----------------------------------------------------------------------------
create or replace function :"schema".guardar_ubicacion(p jsonb)
returns jsonb language plpgsql security definer set search_path = :"schema", public as $fn$
declare
  s record;
  v_id uuid := nullif(p->>'id', '')::uuid;
  v_dep uuid := nullif(p->>'deposito_id', '')::uuid;
  v_padre uuid := nullif(p->>'parent_id', '')::uuid;
  v_nombre text := nullif(upper(regexp_replace(btrim(coalesce(p->>'nombre', '')), '\s+', ' ', 'g')), '');
  v_activo boolean := coalesce((p->>'activo')::boolean, true);
  prev record;
  padre record;
begin
  select * into s from inv_sesion(array['ADMIN']);
  if v_nombre is null then raise exception 'Escribí el nombre'; end if;
  if length(v_nombre) > 20 then raise exception 'El nombre es muy largo (hasta 20 letras)'; end if;
  if not exists (select 1 from depositos where id = v_dep and empresa_id = s.s_empresa) then
    raise exception 'Depósito no encontrado';
  end if;
  if v_padre is not null then
    select * into padre from ubicaciones where id = v_padre and empresa_id = s.s_empresa;
    if not found or padre.deposito_id <> v_dep then raise exception 'Pasillo no encontrado'; end if;
    if padre.parent_id is not null then raise exception 'Un estante va dentro de un pasillo'; end if;
  end if;

  begin
    if v_id is null then
      insert into ubicaciones (empresa_id, deposito_id, parent_id, nombre)
        values (s.s_empresa, v_dep, v_padre, v_nombre) returning id into v_id;
    else
      select * into prev from ubicaciones where id = v_id and empresa_id = s.s_empresa for update;
      if not found then raise exception 'Ubicación no encontrada'; end if;
      if prev.deposito_id <> v_dep or prev.parent_id is distinct from v_padre then
        raise exception 'No se puede mover a otro depósito o pasillo: creala de nuevo donde va';
      end if;
      if prev.activo and not v_activo and exists (
        select 1 from stock_ubicaciones su join ubicaciones x on x.id = su.ubicacion_id
         where su.cantidad > 0 and (x.id = v_id or x.parent_id = v_id)) then
        raise exception 'Tiene mercadería adentro: trasladala a otro lugar antes de desactivarlo';
      end if;
      update ubicaciones set nombre = v_nombre, activo = v_activo, updated_at = now() where id = v_id;
      -- Un pasillo desactivado desactiva sus estantes.
      if prev.parent_id is null and not v_activo then
        update ubicaciones set activo = false, updated_at = now() where parent_id = v_id and activo;
      end if;
    end if;
  exception when unique_violation then
    if v_padre is null then raise exception 'Ya hay un pasillo "%" en este depósito', v_nombre; end if;
    raise exception 'Ya hay un estante "%" en este pasillo', v_nombre;
  end;
  return jsonb_build_object('id', v_id);
end;
$fn$;

revoke all on function :"schema".tg_stock_ubicaciones_ajustar() from public, anon;
revoke all on function :"schema".ubicaciones_listado() from public, anon;
grant execute on function :"schema".ubicaciones_listado() to authenticated, service_role;
revoke all on function :"schema".ubicacion_contenido(uuid, uuid) from public, anon;
grant execute on function :"schema".ubicacion_contenido(uuid, uuid) to authenticated, service_role;
revoke all on function :"schema".trasladar_ubicacion(jsonb) from public, anon;
grant execute on function :"schema".trasladar_ubicacion(jsonb) to authenticated, service_role;
revoke all on function :"schema".guardar_ubicacion(jsonb) from public, anon;
grant execute on function :"schema".guardar_ubicacion(jsonb) to authenticated, service_role;

notify pgrst, 'reload schema';
commit;
