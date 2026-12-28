-- =============================================================================
-- 206 — Retiros del delivery: cuánto retira del local, cuánto devuelve y cuánto le sobra. Va después de 198.
--
-- El delivery anota desde su página cuántos productos retira del local (y si devuelve); la tienda lo ve
-- y lo corrige en Caja › Retiros del delivery. Lo entregado sale solo de sus entregas marcadas, y lo que
-- le sobra pasa al día siguiente (saldo en mano).
-- Aditivo e IDEMPOTENTE.
-- =============================================================================
begin;
set local search_path to :"schema", public;

create table if not exists :"schema".entregas_retiros (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references :"schema".empresas(id) on delete cascade,
  repartidor_id uuid not null references :"schema".entregas_repartidores(id) on delete cascade,
  fecha date not null,
  tipo text not null check (tipo in ('retiro', 'devolucion', 'ajuste')),
  cantidad integer not null check (cantidad <> 0 and abs(cantidad) <= 10000),
  nota text check (nota is null or length(nota) <= 300),
  origen text not null default 'delivery' check (origen in ('delivery', 'erp')),
  creado_por uuid,
  creado_por_nombre text,
  creado_at timestamptz not null default now()
);
create index if not exists entregas_retiros_rep_fecha on :"schema".entregas_retiros (empresa_id, repartidor_id, fecha);

alter table :"schema".entregas_retiros enable row level security;
alter table :"schema".entregas_retiros force row level security;
revoke all on :"schema".entregas_retiros from public, anon, authenticated;
grant all on :"schema".entregas_retiros to service_role;
drop policy if exists entregas_retiros_empresa on :"schema".entregas_retiros;
create policy entregas_retiros_empresa on :"schema".entregas_retiros
  using (empresa_id = empresa_actual()) with check (empresa_id = empresa_actual());

commit;

notify pgrst, 'reload schema';
