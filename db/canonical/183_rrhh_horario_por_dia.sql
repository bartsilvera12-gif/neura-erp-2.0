-- =============================================================================
-- RR HH: horario distinto por día (QA del ERP local, 10-dic-2026).
-- El legajo ya guarda UN horario (entrada/salida) para todos los días que trabaja. Ahora cada
-- día puede tener el suyo (ej. sábados hasta las 12): rrhh_legajos.horario_por_dia guarda solo
-- los días que NO usan el horario habitual → {"6": {"entrada": "08:00", "salida": "12:00"}}.
-- Se guarda con su propia función (no se toca rrhh_guardar_legajo) y queda en el historial.
-- IDEMPOTENTE. Va después de 120.
-- =============================================================================

begin;
set local search_path to :"schema", public;

alter table :"schema".rrhh_legajos
  add column if not exists horario_por_dia jsonb not null default '{}'::jsonb;

create or replace function :"schema".rrhh_guardar_horario_dia(p_usuario uuid, p jsonb)
returns void language plpgsql security definer set search_path = :"schema", public as $fn$
declare
  s record;
  k text;
  e text;
  sa text;
  v jsonb := '{}'::jsonb;
  v_antes jsonb;
  v_txt_antes text;
  v_txt text;
begin
  select * into s from rrhh_sesion();
  select horario_por_dia into v_antes from rrhh_legajos where usuario_id = p_usuario and empresa_id = s.s_empresa for update;
  if not found then raise exception 'Primero guardá la ficha de la persona'; end if;

  if p is not null and jsonb_typeof(p) = 'object' then
    for k in select jsonb_object_keys(p) loop
      if k !~ '^[1-7]$' then raise exception 'Día inválido en el horario'; end if;
      e := nullif(left(coalesce(p->k->>'entrada', ''), 5), '');
      sa := nullif(left(coalesce(p->k->>'salida', ''), 5), '');
      if e is null and sa is null then continue; end if;
      if coalesce(e, '00:00') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or coalesce(sa, '00:00') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
        raise exception 'Hora inválida en el horario por día';
      end if;
      v := v || jsonb_build_object(k, jsonb_strip_nulls(jsonb_build_object('entrada', e, 'salida', sa)));
    end loop;
  end if;

  if v is not distinct from coalesce(v_antes, '{}'::jsonb) then return; end if;
  update rrhh_legajos set horario_por_dia = v, updated_at = now() where usuario_id = p_usuario;

  select string_agg((array['Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sá', 'Do'])[d.key::int] || ' ' || coalesce(d.value->>'entrada', '—') || ' a ' || coalesce(d.value->>'salida', '—'), ', ' order by d.key)
    into v_txt_antes from jsonb_each(coalesce(v_antes, '{}'::jsonb)) d;
  select string_agg((array['Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sá', 'Do'])[d.key::int] || ' ' || coalesce(d.value->>'entrada', '—') || ' a ' || coalesce(d.value->>'salida', '—'), ', ' order by d.key)
    into v_txt from jsonb_each(v) d;
  insert into rrhh_historial (empresa_id, usuario_id, accion, detalle, actor_nombre)
  values (s.s_empresa, p_usuario, 'actualizado',
          jsonb_build_object('cambios', jsonb_build_array(jsonb_build_object('campo', 'Horario distinto por día', 'antes', v_txt_antes, 'despues', v_txt))), s.s_nombre);
end;
$fn$;

revoke all on function :"schema".rrhh_guardar_horario_dia(uuid, jsonb) from public, anon;
grant execute on function :"schema".rrhh_guardar_horario_dia(uuid, jsonb) to authenticated;

commit;

notify pgrst, 'reload schema';
