-- =============================================================================
-- 196 — Pedidos de WhatsApp: hojas de ruta del delivery. Va después de 172 y 182.
--
-- En Caja › Pedidos de WhatsApp, lo preparado con envío se manda a una hoja de ruta: el delivery
-- recibe un link (sin usuario) con sus paradas ordenadas y marca cada una En camino → Entregado
-- (o No entregado, con motivo). Al marcar En camino, el cliente recibe por WhatsApp el link de
-- seguimiento de su pedido (otro token, uno por parada).
--
-- Las tablas las usa solo el servidor (service_role): la app valida permisos y tokens antes.
-- Aditivo e IDEMPOTENTE.
-- =============================================================================
begin;
set local search_path to :"schema", public;

create table if not exists :"schema".entregas_rutas (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references :"schema".empresas(id) on delete cascade,
  numero integer not null,
  repartidor text not null check (length(trim(repartidor)) between 1 and 80),
  repartidor_telefono text,
  token text not null unique,
  estado text not null default 'activa' check (estado in ('activa', 'finalizada', 'anulada')),
  creado_por uuid references :"schema".usuarios(id) on delete set null,
  creado_por_nombre text,
  creado_at timestamptz not null default now(),
  finalizada_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (empresa_id, numero)
);
create index if not exists entregas_rutas_empresa_idx on :"schema".entregas_rutas (empresa_id, creado_at desc);

create table if not exists :"schema".entregas_paradas (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references :"schema".empresas(id) on delete cascade,
  ruta_id uuid not null references :"schema".entregas_rutas(id) on delete cascade,
  pedido_id uuid not null references :"schema".pedidos_mostrador(id) on delete cascade,
  secuencia integer not null default 0,
  estado text not null default 'asignado' check (estado in ('asignado', 'en_camino', 'entregado', 'no_entregado')),
  seguimiento_token text not null unique,
  motivo text,
  en_camino_at timestamptz,
  entregado_at timestamptz,
  creado_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- Un pedido está en una sola ruta viva a la vez (el no entregado puede volver a salir en otra).
create unique index if not exists entregas_paradas_pedido_vivo on :"schema".entregas_paradas (pedido_id) where estado <> 'no_entregado';
create index if not exists entregas_paradas_ruta_idx on :"schema".entregas_paradas (ruta_id, secuencia);

do $do$
declare
  t text;
begin
  foreach t in array array['entregas_rutas', 'entregas_paradas'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('revoke all on %I from public, anon, authenticated', t);
    execute format('grant all on %I to service_role', t);
    execute format($p$drop policy if exists %1$s_empresa on %1$I$p$, t);
    execute format($p$create policy %1$s_empresa on %1$I using (empresa_id = empresa_actual()) with check (empresa_id = empresa_actual())$p$, t);
  end loop;
end;
$do$;

commit;

notify pgrst, 'reload schema';
