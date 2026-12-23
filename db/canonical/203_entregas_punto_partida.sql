-- =============================================================================
-- 203 — Hojas de ruta: punto de partida. Va después de 196–198.
--
-- La tienda guarda sus puntos de partida (el local, el depósito, la casa del delivery) y al armar una
-- hoja de ruta elige desde dónde sale: las paradas se ordenan desde ahí (la más cercana primero) y el
-- delivery ve de dónde sale y a cuántos km queda cada entrega. La ruta guarda el punto elegido.
-- Aditivo e IDEMPOTENTE.
-- =============================================================================
begin;
set local search_path to :"schema", public;

create table if not exists :"schema".entregas_partidas (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references :"schema".empresas(id) on delete cascade,
  nombre text not null check (length(trim(nombre)) between 1 and 60),
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  predeterminada boolean not null default false,
  creado_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists entregas_partidas_nombre on :"schema".entregas_partidas (empresa_id, lower(trim(nombre)));

alter table :"schema".entregas_partidas enable row level security;
alter table :"schema".entregas_partidas force row level security;
revoke all on :"schema".entregas_partidas from public, anon, authenticated;
grant all on :"schema".entregas_partidas to service_role;
drop policy if exists entregas_partidas_empresa on :"schema".entregas_partidas;
create policy entregas_partidas_empresa on :"schema".entregas_partidas
  using (empresa_id = empresa_actual()) with check (empresa_id = empresa_actual());

alter table :"schema".entregas_rutas add column if not exists partida_nombre text;
alter table :"schema".entregas_rutas add column if not exists partida_lat double precision;
alter table :"schema".entregas_rutas add column if not exists partida_lng double precision;

commit;

notify pgrst, 'reload schema';
