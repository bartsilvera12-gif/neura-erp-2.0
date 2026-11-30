-- =============================================================================
-- PEDIDOS DE MESA CARGADOS POR EL MOZO (pedido del dueño, 30-nov-2026). Receta 179,
-- va después de 68/70/72/73/74/75.
--
-- Hasta ahora un pedido de mesa SOLO podía nacer del QR del cliente (/m/<token>). El mozo que
-- toma el pedido en la mesa no tenía por dónde cargarlo. Ahora, desde Caja › Pedidos de mesas ›
-- "Cargar pedido" (/caja/mesas/cargar), el mozo elige la mesa, arma el pedido con la misma carta
-- (y los mismos modificadores) y lo manda derecho a la cocina.
--
-- No se toca nada del QR: se reusa mesa_pedido_publico_crear (los precios, el stock, los
-- modificadores y los límites siguen saliendo de la base, en un solo lugar).
--
-- Funciones nuevas (authenticated, exigen "Atender pedidos de mesas"):
--   · mesas_mozo_listar()                      las mesas activas del alcance del perfil con su
--                                              cuenta abierta (total, pedidos, sin atender).
--   · mesa_menu_mozo(mesa)                     la carta de esa mesa (lo mismo que ve el QR).
--   · mesa_pedido_mozo_crear(mesa, items, nota, nombre, aceptar)
--                                              crea el pedido y, si `aceptar` (lo normal), lo
--                                              acepta en el acto: pasa a la cocina y se suma a la
--                                              cuenta de la mesa. Si no alcanza el stock, el pedido
--                                              NO se pierde: queda en "Nuevos" con el aviso.
--
-- Límite heredado del QR: hasta 4 pedidos por mesa por minuto (es de mesa_pedido_publico_crear).
-- Si alguna vez molesta cargando rondas seguidas en la misma mesa, se sube ahí.
--
-- La carga del mozo no es un pedido por QR, pero sí necesita la función "Mesas y QR" prendida
-- (receta 75: el trigger de mesa_pedidos la exige, y sin mesas no hay pantalla).
--
-- IDEMPOTENTE. create or replace preserva grants.
-- =============================================================================
\set ON_ERROR_STOP on
begin;
set search_path to :"schema", public;

-- ── Las mesas que puede atender el mozo (activas, de su sucursal) ──
create or replace function :"schema".mesas_mozo_listar()
returns jsonb language plpgsql stable security definer set search_path = :"schema", public as $fn$
declare
  s record;
begin
  select * into s from mesa_sesion();
  perform exigir_permiso('pedidos_mesas');
  return jsonb_build_object(
    'ahora', now(),
    'mesas', coalesce((select jsonb_agg(jsonb_build_object(
        'id', m.id, 'nombre', m.nombre, 'zona', m.zona,
        'sucursal_id', su.id, 'sucursal_nombre', su.nombre,
        'cuenta_abierta', c.id is not null,
        'cuenta_total', coalesce((select sum(p.total) from mesa_pedidos p
                                   where p.cuenta_id = c.id and p.estado not in ('nuevo', 'rechazado')), 0),
        'cuenta_pedidos', coalesce((select count(*) from mesa_pedidos p
                                     where p.cuenta_id = c.id and p.estado not in ('nuevo', 'rechazado')), 0),
        'pendientes', coalesce((select count(*) from mesa_pedidos p
                                 where p.cuenta_id = c.id and p.estado = 'nuevo'), 0),
        -- Receta 69: "en caja" es la cuenta abierta ya enviada a cobrar (se le pueden seguir sumando pedidos).
        'en_caja', c.en_caja_at is not null)
        order by su.es_principal desc, su.nombre, m.orden, m.nombre)
      from mesas m
      join sucursales su on su.id = m.sucursal_id
      left join mesa_cuentas c on c.mesa_id = m.id and c.estado = 'abierta'
     where m.empresa_id = s.s_empresa and m.activa
       and (s.s_sucursal is null or m.sucursal_id = s.s_sucursal)), '[]'::jsonb));
end;
$fn$;

-- ── Mesa del alcance del perfil (valida empresa, sucursal y que esté activa) ──
create or replace function :"schema".mesa_mozo_mesa(p_mesa_id uuid)
returns mesas language plpgsql stable security definer set search_path = :"schema", public as $fn$
declare
  s record;
  m mesas;
begin
  select * into s from mesa_sesion();
  perform exigir_permiso('pedidos_mesas');
  if p_mesa_id is null then raise exception 'Elegí la mesa'; end if;
  select * into m from mesas where id = p_mesa_id and empresa_id = s.s_empresa;
  if not found then raise exception 'Mesa no encontrada'; end if;
  if s.s_sucursal is not null and m.sucursal_id <> s.s_sucursal then raise exception 'Esa mesa es de otra sucursal'; end if;
  if not m.activa then raise exception 'Esa mesa está desactivada (Configuración › Mesas y QR)'; end if;
  return m;
end;
$fn$;

-- ── La carta de la mesa: exactamente la que ve el cliente en el QR ──
create or replace function :"schema".mesa_menu_mozo(p_mesa_id uuid)
returns jsonb language plpgsql stable security definer set search_path = :"schema", public as $fn$
declare
  m mesas;
begin
  select * into m from mesa_mozo_mesa(p_mesa_id);
  return mesa_menu_publico(m.token);
end;
$fn$;

-- ── El mozo carga el pedido de la mesa (y va derecho a la cocina) ──
create or replace function :"schema".mesa_pedido_mozo_crear(
  p_mesa_id uuid, p_items jsonb, p_nota text default null, p_nombre text default null, p_aceptar boolean default true)
returns jsonb language plpgsql security definer set search_path = :"schema", public as $fn$
declare
  m mesas;
  r jsonb;
  v_id uuid;
  v_aceptado boolean := false;
  v_aviso text := null;
begin
  select * into m from mesa_mozo_mesa(p_mesa_id);
  -- Mismo camino que el QR: precios, stock, modificadores y topes los pone la base en un solo lugar.
  r := mesa_pedido_publico_crear(m.token, p_items, p_nota, p_nombre);
  select id into v_id from mesa_pedidos where mesa_id = m.id and seguimiento = r->>'seguimiento';

  if coalesce(p_aceptar, true) and v_id is not null then
    -- Lo carga quien atiende: no hay nada que aprobar, pasa a la cocina en el acto. Si el stock no
    -- alcanza, el pedido NO se pierde: queda en "Nuevos" para que la caja lo resuelva.
    begin
      perform mesa_pedido_accion(v_id, 'aceptar');
      v_aceptado := true;
    exception when others then
      v_aviso := sqlerrm;
    end;
  end if;

  return jsonb_build_object(
    'numero', (r->>'numero')::integer,
    'total', (r->>'total')::numeric,
    'mesa', m.nombre,
    'aceptado', v_aceptado,
    'aviso', v_aviso);
end;
$fn$;

-- ── Permisos de ejecución ──
revoke all on function :"schema".mesas_mozo_listar() from public, anon;
revoke all on function :"schema".mesa_mozo_mesa(uuid) from public, anon;
revoke all on function :"schema".mesa_menu_mozo(uuid) from public, anon;
revoke all on function :"schema".mesa_pedido_mozo_crear(uuid, jsonb, text, text, boolean) from public, anon;

grant execute on function
  :"schema".mesas_mozo_listar(),
  :"schema".mesa_menu_mozo(uuid),
  :"schema".mesa_pedido_mozo_crear(uuid, jsonb, text, text, boolean)
  to authenticated, service_role;
-- mesa_mozo_mesa es un helper interno (lo llaman las otras dos con security definer).
grant execute on function :"schema".mesa_mozo_mesa(uuid) to service_role;

commit;

notify pgrst, 'reload schema';
