-- =============================================================================
-- 198 — Deliverys con página fija. Va después de 196 y 197.
--
-- Cada delivery tiene UN link propio (/delivery/<token>) que guarda en el celular: ahí le aparecen
-- solas las rutas que le arma la tienda, sin mandarle un link nuevo cada vez. Las rutas ya creadas
-- se vinculan a su delivery por el nombre.
-- Aditivo e IDEMPOTENTE.
-- =============================================================================
begin;
set local search_path to :"schema", public;

create table if not exists :"schema".entregas_repartidores (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references :"schema".empresas(id) on delete cascade,
  nombre text not null check (length(trim(nombre)) between 1 and 80),
  telefono text,
  token text not null unique,
  activo boolean not null default true,
  ubic_lat double precision,
  ubic_lng double precision,
  ubic_precision real,
  ubic_at timestamptz,
  creado_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists entregas_repartidores_nombre on :"schema".entregas_repartidores (empresa_id, lower(trim(nombre)));

alter table :"schema".entregas_rutas add column if not exists repartidor_id uuid references :"schema".entregas_repartidores(id) on delete set null;
create index if not exists entregas_rutas_repartidor_idx on :"schema".entregas_rutas (repartidor_id, estado);

alter table :"schema".entregas_repartidores enable row level security;
alter table :"schema".entregas_repartidores force row level security;
revoke all on :"schema".entregas_repartidores from public, anon, authenticated;
grant all on :"schema".entregas_repartidores to service_role;
drop policy if exists entregas_repartidores_empresa on :"schema".entregas_repartidores;
create policy entregas_repartidores_empresa on :"schema".entregas_repartidores
  using (empresa_id = empresa_actual()) with check (empresa_id = empresa_actual());

-- Los deliverys de las rutas que ya existen (uno por nombre) y el vínculo de esas rutas.
insert into :"schema".entregas_repartidores (empresa_id, nombre, telefono, token)
select distinct on (r.empresa_id, lower(trim(r.repartidor)))
       r.empresa_id, trim(r.repartidor), r.repartidor_telefono, substr(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 1, 48)
  from :"schema".entregas_rutas r
 order by r.empresa_id, lower(trim(r.repartidor)), r.creado_at desc
on conflict do nothing;

update :"schema".entregas_rutas r
   set repartidor_id = d.id
  from :"schema".entregas_repartidores d
 where r.repartidor_id is null and d.empresa_id = r.empresa_id and lower(trim(d.nombre)) = lower(trim(r.repartidor));

commit;

notify pgrst, 'reload schema';
