-- =============================================================================
-- 185 — Sorteos: Top compradores y Ventas por pauta (Click-to-WhatsApp). Va después de 123 y 125.
--
--   · chat_anuncio_clicks: cada vez que alguien escribe desde un anuncio de Meta, el webhook guarda
--     quién (teléfono), por qué anuncio y cuándo. Antes el anuncio solo quedaba en la compra si el bot
--     la tomaba en esa misma conversación; ahora se puede medir cuánta gente trae cada anuncio y
--     cuánta termina comprando, aunque compre después, por otro canal o con un vendedor.
--   · sorteo_pauta(sorteo): cruza los clics con las compras confirmadas de ese sorteo.
--       - Solo clics desde que se creó el sorteo (un anuncio de un sorteo anterior no suma).
--       - De cada persona cuenta su clic MÁS RECIENTE (si entró por dos anuncios, la venta es del último).
--       - Solo compras hechas DESPUÉS de ese clic.
--       - La persona se reconoce por el teléfono sin 595 ni ceros adelante (0981… = 595981…).
--   · sorteo_top_compradores(sorteo, límite): ranking de compradores por boletas confirmadas. Una
--     persona = su cédula; sin cédula, su teléfono; sin teléfono, su nombre.
--
-- Aditivo e IDEMPOTENTE.
-- =============================================================================
begin;
set local search_path to :"schema", public;

create table if not exists :"schema".chat_anuncio_clicks (
  id bigint generated always as identity primary key,
  empresa_id uuid not null references :"schema".empresas(id) on delete cascade,
  conversacion_id uuid references :"schema".chat_conversaciones(id) on delete set null,
  telefono text not null,                          -- sin 595 ni ceros adelante (sorteo_tel_nacional)
  anuncio_id text not null,
  titulo text,
  created_at timestamptz not null default now()
);
create index if not exists chat_anuncio_clicks_idx on :"schema".chat_anuncio_clicks (empresa_id, created_at desc);
create index if not exists chat_anuncio_clicks_tel_idx on :"schema".chat_anuncio_clicks (empresa_id, telefono, created_at desc);

alter table :"schema".chat_anuncio_clicks enable row level security;
alter table :"schema".chat_anuncio_clicks force row level security;
revoke all on :"schema".chat_anuncio_clicks from public, anon, authenticated;
grant all on :"schema".chat_anuncio_clicks to service_role;

-- Teléfono para comparar personas: solo dígitos, sin 595 ni ceros adelante.
create or replace function :"schema".sorteo_tel_nacional(p text) returns text
language sql immutable as $$
  select nullif(ltrim(regexp_replace(regexp_replace(coalesce(p, ''), '\D', '', 'g'), '^595', ''), '0'), '')
$$;

-- Lo llama el webhook (servidor) cuando un mensaje entrante trae el anuncio de origen.
create or replace function :"schema".chat_anuncio_registrar(p_empresa uuid, p_conversacion uuid, p_telefono text,
  p_anuncio text, p_titulo text)
returns void language plpgsql security definer set search_path = :"schema", public as $fn$
declare
  v_tel text := sorteo_tel_nacional(p_telefono);
begin
  if v_tel is null or nullif(btrim(coalesce(p_anuncio, '')), '') is null then return; end if;
  -- El mismo anuncio para la misma persona en 10 minutos es el mismo clic (Meta repite el referral).
  if exists (select 1 from chat_anuncio_clicks
              where empresa_id = p_empresa and telefono = v_tel and anuncio_id = p_anuncio
                and created_at > now() - interval '10 minutes') then
    return;
  end if;
  insert into chat_anuncio_clicks (empresa_id, conversacion_id, telefono, anuncio_id, titulo)
  values (p_empresa, p_conversacion, v_tel, left(p_anuncio, 200), left(nullif(btrim(coalesce(p_titulo, '')), ''), 200));
end;
$fn$;

create or replace function :"schema".sorteo_pauta(p_sorteo uuid)
returns jsonb language plpgsql stable security definer set search_path = :"schema", public as $fn$
declare
  s record;
  v_desde timestamptz;
  v_out jsonb;
begin
  select * into s from sorteo_sesion('sorteos_administrar');
  select created_at into v_desde from sorteos where id = p_sorteo and empresa_id = s.s_empresa;
  if v_desde is null then raise exception 'No existe ese sorteo'; end if;

  with pp as (                                     -- cada persona con su último clic en la ventana
    select distinct on (c.telefono) c.telefono, c.created_at as clic_at, c.anuncio_id, c.titulo, c.conversacion_id
      from chat_anuncio_clicks c
     where c.empresa_id = s.s_empresa and c.created_at >= v_desde
     order by c.telefono, c.created_at desc
  ),
  ventas as (
    select sorteo_tel_nacional(o.comprador_telefono) as tel, o.created_at, o.cantidad, o.monto, o.comprador_nombre
      from sorteo_ordenes o
     where o.sorteo_id = p_sorteo and o.empresa_id = s.s_empresa and o.estado = 'confirmada'
  ),
  agg as (
    select pp.telefono, sum(v.cantidad)::int as boletas, sum(v.monto)::numeric as monto,
           max(v.comprador_nombre) as nombre
      from pp join ventas v on v.tel = pp.telefono and v.created_at > pp.clic_at
     group by pp.telefono
  ),
  filas as (
    select pp.*, coalesce(a.boletas, 0) as boletas, coalesce(a.monto, 0) as monto,
           coalesce(a.nombre, ct.nombre, pp.telefono) as nombre,
           (pp.clic_at at time zone 'America/Asuncion')::date as dia
      from pp
      left join agg a on a.telefono = pp.telefono
      left join chat_conversaciones cv on cv.id = pp.conversacion_id
      left join chat_contactos ct on ct.id = cv.contacto_id
  )
  select jsonb_build_object(
    'desde', v_desde,
    'resumen', (select jsonb_build_object(
        'personas', count(*), 'compraron', count(*) filter (where boletas > 0),
        'boletas', coalesce(sum(boletas), 0), 'monto', coalesce(sum(monto), 0)) from filas),
    'por_anuncio', coalesce((select jsonb_agg(x order by x.boletas desc, x.personas desc) from (
        select anuncio_id, max(titulo) as titulo, min(dia) as desde, max(dia) as hasta, count(*) as personas,
               count(*) filter (where boletas > 0) as compraron, sum(boletas)::int as boletas, sum(monto) as monto
          from filas group by anuncio_id) x), '[]'::jsonb),
    'por_dia', coalesce((select jsonb_agg(x order by x.dia) from (
        select dia, count(*) as entraron, count(*) filter (where boletas > 0) as compraron, sum(boletas)::int as boletas
          from filas group by dia) x), '[]'::jsonb),
    'compradores', coalesce((select jsonb_agg(x order by x.boletas desc, x.monto desc) from (
        select nombre, telefono, boletas, monto, dia, anuncio_id, titulo
          from filas where boletas > 0 order by boletas desc, monto desc limit 500) x), '[]'::jsonb))
    into v_out;
  return v_out;
end;
$fn$;

create or replace function :"schema".sorteo_top_compradores(p_sorteo uuid default null, p_limite integer default 50)
returns jsonb language plpgsql stable security definer set search_path = :"schema", public as $fn$
declare
  s record;
  v_lim integer := least(greatest(coalesce(p_limite, 50), 1), 500);
begin
  select * into s from sorteo_sesion('sorteos_vender');
  return coalesce((
    select jsonb_agg(x order by x.boletas desc, x.monto desc)
      from (
        select (array_agg(o.comprador_nombre order by o.created_at desc))[1] as nombre,
               (array_agg(o.comprador_documento order by o.created_at desc) filter (where o.comprador_documento is not null))[1] as documento,
               (array_agg(o.comprador_telefono order by o.created_at desc) filter (where o.comprador_telefono is not null))[1] as telefono,
               (array_agg(o.comprador_ciudad order by o.created_at desc) filter (where o.comprador_ciudad is not null))[1] as ciudad,
               sum(o.cantidad)::int as boletas, sum(o.monto) as monto, count(*)::int as compras,
               max(o.created_at) as ultima
          from sorteo_ordenes o
         where o.empresa_id = s.s_empresa and o.estado = 'confirmada'
           and (p_sorteo is null or o.sorteo_id = p_sorteo)
         group by coalesce(nullif(btrim(o.comprador_documento), ''), sorteo_tel_nacional(o.comprador_telefono),
                           lower(btrim(o.comprador_nombre)))
         order by sum(o.cantidad) desc, sum(o.monto) desc
         limit v_lim) x), '[]'::jsonb);
end;
$fn$;

revoke all on function :"schema".sorteo_tel_nacional(text) from public, anon, authenticated;
grant execute on function :"schema".sorteo_tel_nacional(text) to service_role;
revoke all on function :"schema".chat_anuncio_registrar(uuid, uuid, text, text, text) from public, anon, authenticated;
grant execute on function :"schema".chat_anuncio_registrar(uuid, uuid, text, text, text) to service_role;
revoke all on function :"schema".sorteo_pauta(uuid) from public, anon;
grant execute on function :"schema".sorteo_pauta(uuid) to authenticated, service_role;
revoke all on function :"schema".sorteo_top_compradores(uuid, integer) from public, anon;
grant execute on function :"schema".sorteo_top_compradores(uuid, integer) to authenticated, service_role;

notify pgrst, 'reload schema';
commit;
