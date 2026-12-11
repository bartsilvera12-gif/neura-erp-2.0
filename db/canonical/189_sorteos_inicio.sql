-- =============================================================================
-- 189 — Sorteos: datos del Inicio (dashboard) para un ERP de sorteos. Va después de 185.
--
-- sorteo_inicio(sorteo): del sorteo elegido (sin elegir: el activo más reciente; si no hay activo,
-- el último creado) devuelve de una sola vez:
--   · sorteo + stats (vendidos, reservados, monto, por revisar…)
--   · hoy y ayer HASTA LA MISMA HORA (boletas, monto, compras) — hora de Paraguay
--   · por_dia: boletas y monto confirmados de los últimos 14 días
--   · canales: WhatsApp / vendedor / web / manual
--   · vendedores (top 5), compradores (top 5) y las últimas 8 compras
--   · escribieron_hoy: personas que escribieron por WhatsApp hoy
--   · sorteos: la lista para elegir otro
-- Permiso: sorteos_vender.
--
-- Aditivo e IDEMPOTENTE.
-- =============================================================================
begin;
set local search_path to :"schema", public;

create or replace function :"schema".sorteo_inicio(p_sorteo uuid default null)
returns jsonb language plpgsql stable security definer set search_path = :"schema", public as $fn$
declare
  s record;
  v_id uuid;
  v_hoy timestamptz := date_trunc('day', now() at time zone 'America/Asuncion') at time zone 'America/Asuncion';
  v_ayer timestamptz := v_hoy - interval '1 day';
  v_ahora_ayer timestamptz := now() - interval '1 day';
  v_out jsonb;
begin
  select * into s from sorteo_sesion('sorteos_vender');
  select id into v_id from sorteos
   where empresa_id = s.s_empresa and (p_sorteo is null or id = p_sorteo)
   order by (estado = 'activo') desc, created_at desc limit 1;

  if v_id is null then
    return jsonb_build_object('sorteo', null, 'sorteos', '[]'::jsonb);
  end if;

  with o as (
    select * from sorteo_ordenes where sorteo_id = v_id and empresa_id = s.s_empresa
  ), conf as (select * from o where estado = 'confirmada')
  select jsonb_build_object(
    'sorteo', (select jsonb_build_object('id', x.id, 'nombre', x.nombre, 'estado', x.estado, 'imagen_url', x.imagen_url,
                                         'fecha_sorteo', x.fecha_sorteo, 'precio', x.precio, 'slug', x.slug, 'created_at', x.created_at)
                 from sorteos x where x.id = v_id),
    'stats', sorteo_stats(v_id),
    'hoy', (select jsonb_build_object('boletas', coalesce(sum(cantidad), 0), 'monto', coalesce(sum(monto), 0), 'compras', count(*))
              from conf where created_at >= v_hoy),
    'ayer', (select jsonb_build_object('boletas', coalesce(sum(cantidad), 0), 'monto', coalesce(sum(monto), 0), 'compras', count(*))
               from conf where created_at >= v_ayer and created_at < v_ahora_ayer),
    'por_dia', (select coalesce(jsonb_agg(jsonb_build_object('dia', d.dia, 'boletas', coalesce(t.boletas, 0), 'monto', coalesce(t.monto, 0)) order by d.dia), '[]'::jsonb)
                  from (select (v_hoy at time zone 'America/Asuncion')::date - g as dia
                          from generate_series(0, 13) g) d
                  left join (select (created_at at time zone 'America/Asuncion')::date as dia, sum(cantidad) as boletas, sum(monto) as monto
                               from conf where created_at >= v_hoy - interval '13 days' group by 1) t on t.dia = d.dia),
    'canales', (select coalesce(jsonb_agg(jsonb_build_object('canal', canal, 'boletas', b, 'monto', m) order by b desc), '[]'::jsonb)
                  from (select canal, sum(cantidad) as b, sum(monto) as m from conf group by canal) c),
    'vendedores', (select coalesce(jsonb_agg(jsonb_build_object('nombre', nombre, 'boletas', b, 'monto', m) order by b desc), '[]'::jsonb)
                     from (select v.nombre, sum(c.cantidad) as b, sum(c.monto) as m
                             from conf c join sorteo_vendedores v on v.id = c.vendedor_id
                            group by v.id, v.nombre order by 2 desc limit 5) z),
    'compradores', coalesce(sorteo_top_compradores(v_id, 5), '[]'::jsonb),
    'ultimas', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'numero', numero, 'nombre', comprador_nombre, 'cantidad', cantidad, 'monto', monto,
                                                             'canal', canal, 'estado', estado, 'created_at', created_at) order by created_at desc), '[]'::jsonb)
                  from (select * from o where estado in ('confirmada', 'en_revision') order by created_at desc limit 8) u),
    'escribieron_hoy', (select count(distinct cv.contacto_id) from chat_mensajes m join chat_conversaciones cv on cv.id = m.conversacion_id
                         where m.empresa_id = s.s_empresa and not m.from_me and m.created_at >= v_hoy),
    'sorteos', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'nombre', nombre, 'estado', estado) order by (estado = 'activo') desc, created_at desc), '[]'::jsonb)
                  from (select * from sorteos where empresa_id = s.s_empresa order by (estado = 'activo') desc, created_at desc limit 20) z)
  ) into v_out;
  return v_out;
end;
$fn$;

revoke all on function :"schema".sorteo_inicio(uuid) from public, anon;
grant execute on function :"schema".sorteo_inicio(uuid) to authenticated, service_role;

notify pgrst, 'reload schema';
commit;
