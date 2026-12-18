-- =============================================================================
-- 192 · UBICACIONES DENTRO DE CADA DEPÓSITO: pasillos y estantes. Va después de la 191.
--
-- Traído de Mauro Moto Repuestos (2026-12-18, "tipo subdepósitos, que pueda agregar"). Cada depósito
-- tiene pasillos y cada pasillo sus estantes; se agregan en Inventario › Depósitos.
--   · Son UBICACIONES, no depósitos: el stock sigue siendo del depósito (la caja vende de su
--     depósito; si los estantes fueran depósitos, lo cargado ahí no se podría vender).
--   · ubicaciones: parent_id null = pasillo; con parent_id = estante de ese pasillo. Dos niveles.
--   · guardar_ubicacion (ADMIN) para alta / renombrar / desactivar.
-- IDEMPOTENTE.
-- =============================================================================
\set ON_ERROR_STOP on
begin;
set search_path to :"schema", public;

create table if not exists :"schema".ubicaciones (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references :"schema".empresas(id) on delete cascade,
  deposito_id uuid not null references :"schema".depositos(id) on delete cascade,
  parent_id uuid references :"schema".ubicaciones(id) on delete cascade,
  nombre text not null,
  activo boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Nombre corto: "PASILLO 1", "ESTANTE 12"…
  constraint chk_ubicacion_nombre check (btrim(nombre) <> '' and length(nombre) <= 20)
);
-- Sin repetidos: pasillos dentro del depósito, estantes dentro del pasillo.
create unique index if not exists uq_ubicaciones_nombre on :"schema".ubicaciones
  (deposito_id, coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(btrim(nombre)));
create index if not exists ubicaciones_deposito_idx on :"schema".ubicaciones (deposito_id);

alter table :"schema".ubicaciones enable row level security;
alter table :"schema".ubicaciones force row level security;
drop policy if exists ubicaciones_lectura on :"schema".ubicaciones;
create policy ubicaciones_lectura on :"schema".ubicaciones for select to authenticated using (empresa_id = :"schema".empresa_actual());
revoke all on :"schema".ubicaciones from anon, authenticated;
grant select on :"schema".ubicaciones to authenticated;
grant all on :"schema".ubicaciones to service_role;

-- Alta / edición: { id?, deposito_id, parent_id? (pasillo, para un estante), nombre, activo? } → { id }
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

revoke all on function :"schema".guardar_ubicacion(jsonb) from public, anon;
grant execute on function :"schema".guardar_ubicacion(jsonb) to authenticated, service_role;

notify pgrst, 'reload schema';
commit;
