-- =============================================================================
-- 187 — Sorteos: Audiencias (listas de personas para campañas y para exportar a Excel). Va después de 185.
--
-- sorteo_audiencia(p) arma la lista de personas (una por teléfono, sin 595 ni ceros adelante) que
-- cumplen ALGUNO de los tipos elegidos, dentro de un período y de uno o más sorteos:
--
--   escribieron     escribieron por WhatsApp en el período
--   compraron       compras confirmadas (suma boletas y monto por persona)
--   en_revision     mandaron comprobante y está por revisar
--   no_pagaron      reservaron y no pagaron (pendiente o vencida) y no tienen otra compra en ese sorteo
--   no_compraron    escribieron y no compraron (en el sorteo elegido; sin sorteo, en el período)
--   compraron_antes compraron en "sorteos anteriores" y todavía no en los sorteos elegidos (sin período)
--   anuncio         escribieron desde un anuncio de Meta (receta 185)
--   respondieron    respondieron una campaña (p.campana; receta 188)
--
-- excluir_campana_horas: saca a quien recibió CUALQUIER campaña en las últimas N horas (no saturar).
-- p: { tipos[], desde?, hasta? (timestamptz; null = sin límite), sorteos[]?, sorteos_anteriores[]?,
--      boletas_min?, boletas_max? (compras: suma por persona), excluir[]? / agregar[]? (teléfonos),
--      campana? (respondieron), excluir_campana_horas?, limite? (≤ 15.000) }
-- Devuelve { total, filas: [{ telefono (595…), nombre, ultimo, detalle, origen }] } (filas: hasta `limite`).
--
-- Aditivo e IDEMPOTENTE.
-- =============================================================================
begin;
set local search_path to :"schema", public;

create or replace function :"schema".sorteo_audiencia(p jsonb)
returns jsonb language plpgsql stable security definer set search_path = :"schema", public as $fn$
declare
  s record;
  v_tipos text[] := array(select jsonb_array_elements_text(coalesce(p->'tipos', '[]'::jsonb)));
  v_desde timestamptz := coalesce(nullif(p->>'desde', '')::timestamptz, '-infinity');
  v_hasta timestamptz := coalesce(nullif(p->>'hasta', '')::timestamptz, 'infinity');
  v_sorteos uuid[] := array(select jsonb_array_elements_text(coalesce(p->'sorteos', '[]'::jsonb))::uuid);
  v_antes uuid[] := array(select jsonb_array_elements_text(coalesce(p->'sorteos_anteriores', '[]'::jsonb))::uuid);
  v_bmin integer := nullif(p->>'boletas_min', '')::integer;
  v_bmax integer := nullif(p->>'boletas_max', '')::integer;
  v_excluir text[] := array(select sorteo_tel_nacional(x) from jsonb_array_elements_text(coalesce(p->'excluir', '[]'::jsonb)) x);
  v_agregar text[] := array(select sorteo_tel_nacional(x) from jsonb_array_elements_text(coalesce(p->'agregar', '[]'::jsonb)) x);
  v_lim integer := least(greatest(coalesce((p->>'limite')::integer, 15000), 1), 15000);
  v_campana uuid := nullif(p->>'campana', '')::uuid;
  v_horas integer := nullif(p->>'excluir_campana_horas', '')::integer;
  v_hay_sorteo boolean;
  v_out jsonb;
begin
  select * into s from sorteo_sesion('sorteos_administrar');
  if cardinality(v_tipos) = 0 then raise exception 'Elegí qué personas querés'; end if;
  if exists (select 1 from unnest(v_tipos) t where t not in ('escribieron', 'compraron', 'en_revision', 'no_pagaron', 'no_compraron', 'compraron_antes', 'anuncio', 'respondieron')) then
    raise exception 'Tipo de audiencia inválido';
  end if;
  if 'compraron_antes' = any(v_tipos) then
    if cardinality(v_antes) = 0 then raise exception 'Elegí en qué sorteos ya compraron'; end if;
    if cardinality(v_sorteos) = 0 then raise exception 'Elegí en qué sorteos todavía no compraron'; end if;
    if v_antes && v_sorteos then raise exception 'Un sorteo no puede estar en "ya compraron" y en "todavía no compraron"'; end if;
  end if;
  if 'respondieron' = any(v_tipos) and v_campana is null then raise exception 'Elegí la campaña'; end if;
  if v_horas is not null and (v_horas < 1 or v_horas > 720) then raise exception 'Las horas para no repetir campañas van de 1 a 720'; end if;
  if v_bmin is not null and v_bmax is not null and v_bmin > v_bmax then raise exception 'El mínimo de boletas no puede ser mayor que el máximo'; end if;
  if v_desde > v_hasta then raise exception 'La fecha desde no puede ser posterior a la fecha hasta'; end if;
  -- Solo sorteos de esta empresa.
  v_sorteos := array(select id from sorteos where empresa_id = s.s_empresa and id = any(v_sorteos));
  v_antes := array(select id from sorteos where empresa_id = s.s_empresa and id = any(v_antes));
  v_hay_sorteo := cardinality(v_sorteos) > 0;

  with
  ordenes as (
    select sorteo_tel_nacional(o.comprador_telefono) as tel, o.comprador_nombre as nombre, o.sorteo_id, o.estado,
           o.cantidad, o.monto, coalesce(o.revisado_at, o.created_at) as fecha, o.created_at
      from sorteo_ordenes o
     where o.empresa_id = s.s_empresa and o.comprador_telefono is not null
  ),
  -- Quienes compraron (o mandaron comprobante) en los sorteos elegidos; sin sorteo, dentro del período.
  compradores as (
    select distinct tel from ordenes
     where estado in ('confirmada', 'en_revision')
       and (case when v_hay_sorteo then sorteo_id = any(v_sorteos) else created_at >= v_desde and created_at < v_hasta end)
  ),
  escribieron as (
    select sorteo_tel_nacional(ct.telefono) as tel, max(nullif(btrim(ct.nombre), '')) as nombre, max(m.created_at) as ultimo,
           null::text as detalle, 'Escribió' as origen
      from chat_mensajes m
      join chat_conversaciones cv on cv.id = m.conversacion_id
      join chat_contactos ct on ct.id = cv.contacto_id
     where m.empresa_id = s.s_empresa and not m.from_me and ct.telefono is not null
       and m.created_at >= v_desde and m.created_at < v_hasta
     group by 1
  ),
  compras as (                                     -- compraron / en revisión, con boletas sumadas
    select o.tel, max(o.nombre) as nombre, max(o.fecha) as ultimo,
           sum(o.cantidad)::text || ' bol. · Gs ' || replace(to_char(sum(o.monto), 'FM999,999,999,999'), ',', '.') as detalle,
           case when bool_or(o.estado = 'confirmada') then 'Compró' else 'Comprobante en revisión' end as origen
      from ordenes o
     where o.estado = any(array_remove(array[case when 'compraron' = any(v_tipos) then 'confirmada' end,
                                              case when 'en_revision' = any(v_tipos) then 'en_revision' end], null))
       and o.fecha >= v_desde and o.fecha < v_hasta
       and (not v_hay_sorteo or o.sorteo_id = any(v_sorteos))
     group by o.tel
    having (v_bmin is null or sum(o.cantidad) >= v_bmin) and (v_bmax is null or sum(o.cantidad) <= v_bmax)
  ),
  no_pagaron as (
    select o.tel, max(o.nombre) as nombre, max(o.created_at) as ultimo,
           'Reservó ' || sum(o.cantidad)::text || ' bol. y no pagó' as detalle, 'No pagó' as origen
      from ordenes o
      left join compradores c on c.tel = o.tel
     where o.estado in ('pendiente_pago', 'vencida') and c.tel is null
       and o.created_at >= v_desde and o.created_at < v_hasta
       and (not v_hay_sorteo or o.sorteo_id = any(v_sorteos))
     group by o.tel
  ),
  no_compraron as (
    select e.tel, e.nombre, e.ultimo, null::text as detalle, 'Escribió y no compró' as origen
      from escribieron e left join compradores c on c.tel = e.tel
     where c.tel is null
  ),
  compraron_antes as (                             -- sin período: sorteos completos
    select o.tel, max(o.nombre) as nombre, max(o.fecha) as ultimo,
           sum(o.cantidad)::text || ' bol. antes' as detalle, 'Compró en otro sorteo' as origen
      from ordenes o
     where o.estado in ('confirmada', 'en_revision') and o.sorteo_id = any(v_antes)
       and not exists (select 1 from ordenes x where x.tel = o.tel and x.estado in ('confirmada', 'en_revision') and x.sorteo_id = any(v_sorteos))
     group by o.tel
    having (v_bmin is null or sum(o.cantidad) >= v_bmin) and (v_bmax is null or sum(o.cantidad) <= v_bmax)
  ),
  anuncio as (
    select c.telefono as tel, max(ct.nombre) as nombre, max(c.created_at) as ultimo,
           'Anuncio: ' || coalesce((array_agg(c.titulo order by c.created_at desc))[1], (array_agg(c.anuncio_id order by c.created_at desc))[1]) as detalle,
           'Vino por anuncio' as origen
      from chat_anuncio_clicks c
      left join chat_conversaciones cv on cv.id = c.conversacion_id
      left join chat_contactos ct on ct.id = cv.contacto_id
     where c.empresa_id = s.s_empresa and c.created_at >= v_desde and c.created_at < v_hasta
     group by c.telefono
  ),
  respondieron as (
    select d.tel_nacional as tel, max(d.nombre) as nombre, max(d.respondio_at) as ultimo,
           null::text as detalle, 'Respondió la campaña' as origen
      from campana_destinatarios d
     where d.empresa_id = s.s_empresa and d.campana_id = v_campana and d.respondio_at is not null
       and d.respondio_at >= v_desde and d.respondio_at < v_hasta
     group by d.tel_nacional
  ),
  agregados as (
    select t as tel, null::text as nombre, null::timestamptz as ultimo, null::text as detalle, 'Agregado a mano' as origen
      from unnest(v_agregar) t where t is not null
  ),
  todo as (
    select * from escribieron where 'escribieron' = any(v_tipos)
    union all select * from compras where 'compraron' = any(v_tipos) or 'en_revision' = any(v_tipos)
    union all select * from no_pagaron where 'no_pagaron' = any(v_tipos)
    union all select * from no_compraron where 'no_compraron' = any(v_tipos)
    union all select * from compraron_antes where 'compraron_antes' = any(v_tipos)
    union all select * from anuncio where 'anuncio' = any(v_tipos)
    union all select * from respondieron where 'respondieron' = any(v_tipos)
    union all select * from agregados
  ),
  personas as (
    select tel, max(nombre) as nombre, max(ultimo) as ultimo,
           string_agg(distinct detalle, ' · ') as detalle, string_agg(distinct origen, ' · ') as origen
      from todo
     where tel is not null and length(tel) >= 6 and not (tel = any(v_excluir))
       and (v_horas is null or not exists (
             select 1 from campana_destinatarios r
              where r.empresa_id = s.s_empresa and r.tel_nacional = todo.tel
                and r.enviado_at > now() - make_interval(hours => v_horas)))
     group by tel
  )
  select jsonb_build_object(
    'total', (select count(*) from personas),
    'filas', coalesce((select jsonb_agg(jsonb_build_object('telefono', '595' || x.tel, 'nombre', x.nombre, 'ultimo', x.ultimo,
                                                          'detalle', x.detalle, 'origen', x.origen) order by x.ultimo desc nulls last)
                         from (select * from personas order by ultimo desc nulls last limit v_lim) x), '[]'::jsonb))
    into v_out;
  return v_out;
end;
$fn$;

revoke all on function :"schema".sorteo_audiencia(jsonb) from public, anon;
grant execute on function :"schema".sorteo_audiencia(jsonb) to authenticated, service_role;

notify pgrst, 'reload schema';
commit;
