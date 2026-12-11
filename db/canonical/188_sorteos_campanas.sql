-- =============================================================================
-- 188 — Sorteos: Campañas de WhatsApp con plantillas de Meta. Va después de 187.
--
--   · campana_plantillas: copia local de las plantillas aprobadas por Meta de cada canal (se
--     sincronizan desde Meta o YCloud, o se crean desde el sistema y quedan "en revisión").
--   · campanas: un envío masivo (plantilla + variables + encabezado) a una lista de personas.
--     estado: borrador → enviando ⇄ pausada → terminada | cancelada.
--   · campana_destinatarios: una fila por persona (sin repetir teléfono en la campaña), con su
--     estado de entrega (los avisos del proveedor llegan por el webhook) y si respondió.
--
-- Las tablas son solo del servidor (service role): las rutas validan el permiso sorteos_administrar
-- y filtran por empresa. El envío lo hace el servidor por tandas (campana_tomar_lote).
--
-- sorteo_audiencia (receta 187) ya conoce "respondieron" y "excluir_campana_horas", que leen
-- campana_destinatarios: en un schema que ya tenía la 187 vieja, volver a correr la 187 después de esta.
--
-- Aditivo e IDEMPOTENTE.
-- =============================================================================
begin;
set local search_path to :"schema", public;

create table if not exists :"schema".campana_plantillas (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references :"schema".empresas(id) on delete cascade,
  canal_id uuid not null references :"schema".chat_canales(id) on delete cascade,
  nombre text not null,
  idioma text not null default 'es',
  categoria text,                                  -- MARKETING | UTILITY | AUTHENTICATION
  estado text not null default 'PENDING',          -- APPROVED | PENDING | REJECTED | PAUSED | DISABLED
  motivo text,                                     -- por qué la rechazó Meta
  externo_id text,
  componentes jsonb not null default '[]'::jsonb,  -- tal cual Meta
  cuerpo text,
  variables integer not null default 0,            -- {{1}}…{{n}} del cuerpo
  encabezado text not null default 'ninguno',      -- ninguno | texto | imagen | video | documento
  botones jsonb not null default '[]'::jsonb,
  sincronizado_at timestamptz,
  created_at timestamptz not null default now(),
  unique (canal_id, nombre, idioma)
);
create index if not exists campana_plantillas_emp_idx on :"schema".campana_plantillas (empresa_id, canal_id);

create table if not exists :"schema".campanas (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references :"schema".empresas(id) on delete cascade,
  nombre text not null,
  canal_id uuid references :"schema".chat_canales(id) on delete set null,
  plantilla_id uuid references :"schema".campana_plantillas(id) on delete set null,
  plantilla_nombre text,
  idioma text,
  variables jsonb not null default '[]'::jsonb,    -- texto de cada {{n}}: puede llevar {nombre}, {telefono}…
  encabezado_url text,                             -- foto/video/PDF del encabezado (si la plantilla lo pide)
  encabezado_path text,                            -- si se subió al sistema (bucket del chat)
  filtros jsonb,                                   -- la audiencia con la que se armó (para mostrarla)
  estado text not null default 'borrador' check (estado in ('borrador', 'enviando', 'pausada', 'terminada', 'cancelada')),
  ritmo integer not null default 20 check (ritmo between 1 and 80),   -- mensajes por segundo como máximo
  creado_por uuid,
  ultimo_error text,
  created_at timestamptz not null default now(),
  iniciada_at timestamptz,
  terminada_at timestamptz
);
create index if not exists campanas_emp_idx on :"schema".campanas (empresa_id, created_at desc);

create table if not exists :"schema".campana_destinatarios (
  id bigint generated always as identity primary key,
  empresa_id uuid not null references :"schema".empresas(id) on delete cascade,
  campana_id uuid not null references :"schema".campanas(id) on delete cascade,
  telefono text not null,                          -- 595…
  tel_nacional text not null,                      -- sorteo_tel_nacional(telefono)
  nombre text,
  datos jsonb not null default '{}'::jsonb,        -- detalle, origen y columnas del Excel importado
  estado text not null default 'pendiente' check (estado in ('pendiente', 'enviando', 'enviado', 'entregado', 'leido', 'fallido', 'cancelado')),
  error text,
  externo_id text,
  tomado_at timestamptz,
  enviado_at timestamptz,
  respondio_at timestamptz,
  unique (campana_id, tel_nacional)
);
create index if not exists campana_dest_estado_idx on :"schema".campana_destinatarios (campana_id, estado);
create index if not exists campana_dest_externo_idx on :"schema".campana_destinatarios (externo_id) where externo_id is not null;
create index if not exists campana_dest_tel_idx on :"schema".campana_destinatarios (empresa_id, tel_nacional, enviado_at desc);

alter table :"schema".campana_plantillas enable row level security;
alter table :"schema".campana_plantillas force row level security;
alter table :"schema".campanas enable row level security;
alter table :"schema".campanas force row level security;
alter table :"schema".campana_destinatarios enable row level security;
alter table :"schema".campana_destinatarios force row level security;
revoke all on :"schema".campana_plantillas, :"schema".campanas, :"schema".campana_destinatarios from public, anon, authenticated;
grant all on :"schema".campana_plantillas, :"schema".campanas, :"schema".campana_destinatarios to service_role;

-- Toma la próxima tanda para enviar (lo llama el servidor). Lo que quedó "enviando" hace más de
-- 5 minutos (el servidor se reinició a mitad de tanda) vuelve a la cola.
create or replace function :"schema".campana_tomar_lote(p_campana uuid, p_n integer)
returns setof :"schema".campana_destinatarios language plpgsql security definer set search_path = :"schema", public as $fn$
begin
  update campana_destinatarios set estado = 'pendiente', tomado_at = null
   where campana_id = p_campana and estado = 'enviando' and tomado_at < now() - interval '5 minutes';
  if not exists (select 1 from campanas where id = p_campana and estado = 'enviando') then return; end if;
  return query
    update campana_destinatarios d set estado = 'enviando', tomado_at = now()
     where d.id in (select x.id from campana_destinatarios x
                     where x.campana_id = p_campana and x.estado = 'pendiente'
                     order by x.id limit greatest(least(p_n, 500), 1)
                     for update skip locked)
    returning d.*;
end;
$fn$;

-- Cuántos hay en cada estado (y cuántos respondieron) de una o varias campañas.
create or replace function :"schema".campana_conteos(p_empresa uuid, p_campanas uuid[])
returns jsonb language sql stable security definer set search_path = :"schema", public as $fn$
  select coalesce(jsonb_object_agg(campana_id, c), '{}'::jsonb) from (
    select campana_id, jsonb_build_object(
             'total', count(*),
             'pendiente', count(*) filter (where estado in ('pendiente', 'enviando')),
             'enviado', count(*) filter (where estado in ('enviado', 'entregado', 'leido')),
             'entregado', count(*) filter (where estado in ('entregado', 'leido')),
             'leido', count(*) filter (where estado = 'leido'),
             'fallido', count(*) filter (where estado = 'fallido'),
             'cancelado', count(*) filter (where estado = 'cancelado'),
             'respondieron', count(*) filter (where respondio_at is not null)) as c
      from campana_destinatarios
     where empresa_id = p_empresa and campana_id = any(p_campanas)
     group by campana_id) t
$fn$;

-- Una persona escribió: si recibió una campaña en las últimas 72 h, cuenta como respuesta (la última).
create or replace function :"schema".campana_registrar_respuesta(p_empresa uuid, p_telefono text)
returns void language plpgsql security definer set search_path = :"schema", public as $fn$
declare v_tel text := sorteo_tel_nacional(p_telefono);
begin
  if v_tel is null then return; end if;
  update campana_destinatarios set respondio_at = now()
   where id = (select id from campana_destinatarios
                where empresa_id = p_empresa and tel_nacional = v_tel and respondio_at is null
                  and estado in ('enviado', 'entregado', 'leido') and enviado_at > now() - interval '72 hours'
                order by enviado_at desc limit 1);
end;
$fn$;

revoke all on function :"schema".campana_tomar_lote(uuid, integer) from public, anon, authenticated;
revoke all on function :"schema".campana_conteos(uuid, uuid[]) from public, anon, authenticated;
revoke all on function :"schema".campana_registrar_respuesta(uuid, text) from public, anon, authenticated;
grant execute on function :"schema".campana_tomar_lote(uuid, integer) to service_role;
grant execute on function :"schema".campana_conteos(uuid, uuid[]) to service_role;
grant execute on function :"schema".campana_registrar_respuesta(uuid, text) to service_role;

notify pgrst, 'reload schema';
commit;
