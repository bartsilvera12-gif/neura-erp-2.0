-- =============================================================================
-- 190 — Omnicanal: separar en la bandeja los chats que atiende el BOT de los que atiende un ASESOR.
-- Va después de 95 (chat_bandeja) y 125 (bot de sorteos).
--
--   · chat_conversaciones.bot_atiende: true mientras el bot lleva la conversación. Lo prende el bot
--     (sorteos / bot vendedor) cuando contesta; lo apaga:
--       - un asesor que escribe en el chat (trigger en chat_mensajes; las notas internas no cuentan),
--       - el cliente que pide hablar con una persona (el bot),
--       - "Tomar la conversación" (chat_tomar_de_bot).
--   · chat_bandeja: vista nueva 'bot'; Mías / Sin asignar / Todas ya no muestran los del bot.
--     Contador nuevo: bot. Cada fila trae bot_atiende.
--   · chat_tomar_de_bot(conversación): el asesor la toma (queda asignada a él si no tenía) y el bot
--     de sorteos se calla (paso "humano").
--
-- Aditivo e IDEMPOTENTE (chat_bandeja se parchea una sola vez: marca "-- 190").
-- =============================================================================
begin;
set local search_path to :"schema", public;

alter table :"schema".chat_conversaciones add column if not exists bot_atiende boolean not null default false;
create index if not exists chat_conversaciones_bot_idx on :"schema".chat_conversaciones (empresa_id) where bot_atiende and estado <> 'cerrada';

-- Un asesor escribió: el chat pasa a ser de los asesores.
create or replace function :"schema".chat_bot_suelta() returns trigger
language plpgsql security definer set search_path = :"schema", public as $fn$
begin
  if new.from_me and new.autor_usuario_id is not null and new.tipo is distinct from 'nota' then
    update chat_conversaciones set bot_atiende = false where id = new.conversacion_id and bot_atiende;
  end if;
  return new;
end;
$fn$;
revoke all on function :"schema".chat_bot_suelta() from public, anon, authenticated;
drop trigger if exists trg_chat_bot_suelta on :"schema".chat_mensajes;
create trigger trg_chat_bot_suelta after insert on :"schema".chat_mensajes
  for each row execute function :"schema".chat_bot_suelta();

-- Cambió quién atiende → avisa a la lista en vivo (sale de "Bot" y entra a las de asesores, o al revés).
create or replace function :"schema".tg_chat_bot_cambio() returns trigger
language plpgsql security definer set search_path = :"schema", public as $fn$
begin
  if new.bot_atiende is distinct from old.bot_atiende then
    perform chat_avisar('chat:' || new.empresa_id, 'conversacion',
      jsonb_build_object('id', new.id, 'asignado_id', new.asignado_id, 'estado', new.estado, 'ultimo_mensaje_at', new.ultimo_mensaje_at,
                         'no_leidos', new.no_leidos, 'bot_atiende', new.bot_atiende));
  end if;
  return null;
end;
$fn$;
revoke all on function :"schema".tg_chat_bot_cambio() from public, anon, authenticated;
drop trigger if exists trg_chat_bot_cambio on :"schema".chat_conversaciones;
create trigger trg_chat_bot_cambio after update of bot_atiende on :"schema".chat_conversaciones
  for each row execute function :"schema".tg_chat_bot_cambio();

-- La bandeja: vista 'bot' y los del bot fuera de las vistas de asesores.
do $$
declare
  v_def text := pg_get_functiondef('chat_bandeja(text,text,uuid,uuid,timestamptz,uuid,integer,uuid,boolean,integer)'::regprocedure);
  v_anclas text[] := array[
    'c.sla_vence_at, c.primera_respuesta_at, c.espera_motivo,',
    'when ''mias'' then c.asignado_id = v_yo and c.estado <> ''cerrada''',
    'when ''sin_asignar'' then c.asignado_id is null and c.estado <> ''cerrada''',
    'else c.estado <> ''cerrada'' end',
    '''mias'', count(*) filter (where asignado_id = v_yo and estado <> ''cerrada''),',
    '''mias_no_leidas'', count(*) filter (where asignado_id = v_yo and estado <> ''cerrada'' and no_leidos > 0),',
    '''sin_asignar'', count(*) filter (where asignado_id is null and estado <> ''cerrada''),',
    '''abiertas'', count(*) filter (where estado <> ''cerrada''))'];
  a text;
begin
  if position('-- 190' in v_def) > 0 then return; end if;
  foreach a in array v_anclas loop
    if position(a in v_def) = 0 then raise exception 'Receta 190: chat_bandeja no tiene el patrón esperado (%)', a; end if;
  end loop;
  v_def := replace(v_def, v_anclas[1], 'c.sla_vence_at, c.primera_respuesta_at, c.espera_motivo, c.bot_atiende,');
  v_def := replace(v_def, v_anclas[2], v_anclas[2] || ' and not c.bot_atiende');
  v_def := replace(v_def, v_anclas[3], v_anclas[3] || ' and not c.bot_atiende');
  v_def := replace(v_def, v_anclas[4], 'when ''bot'' then c.bot_atiende and c.estado <> ''cerrada''  -- 190
                 else c.estado <> ''cerrada'' and not c.bot_atiende end');
  v_def := replace(v_def, v_anclas[5], '''mias'', count(*) filter (where asignado_id = v_yo and estado <> ''cerrada'' and not bot_atiende),');
  v_def := replace(v_def, v_anclas[6], '''mias_no_leidas'', count(*) filter (where asignado_id = v_yo and estado <> ''cerrada'' and no_leidos > 0 and not bot_atiende),');
  v_def := replace(v_def, v_anclas[7], '''sin_asignar'', count(*) filter (where asignado_id is null and estado <> ''cerrada'' and not bot_atiende),');
  v_def := replace(v_def, v_anclas[8], '''abiertas'', count(*) filter (where estado <> ''cerrada'' and not bot_atiende),
        ''bot'', count(*) filter (where estado <> ''cerrada'' and bot_atiende),
        ''bot_no_leidas'', count(*) filter (where estado <> ''cerrada'' and bot_atiende and no_leidos > 0))');
  execute v_def;
end $$;

-- El asesor toma un chat que llevaba el bot.
create or replace function :"schema".chat_tomar_de_bot(p_conversacion uuid)
returns void language plpgsql security definer set search_path = :"schema", public as $fn$
declare
  v_yo uuid;
begin
  select id into v_yo from usuarios where auth_user_id = auth.uid() and empresa_id = empresa_actual() and activo limit 1;
  if v_yo is null then raise exception 'Sin permiso' using errcode = '42501'; end if;
  update chat_conversaciones
     set bot_atiende = false,
         asignado_id = coalesce(asignado_id, v_yo),
         asignada_at = case when asignado_id is null then now() else asignada_at end,
         updated_at = now()
   where id = p_conversacion and empresa_id = empresa_actual();
  if not found then raise exception 'No existe esa conversación'; end if;
  update sorteo_bot_sesiones set paso = 'humano', updated_at = now() where conversacion_id = p_conversacion;
  -- El bot vendedor (receta 172) también se calla.
  if to_regclass('bot_vendedor_sesiones') is not null then
    execute 'update bot_vendedor_sesiones set paso = ''humano'', updated_at = now() where conversacion_id = $1' using p_conversacion;
  end if;
end;
$fn$;
revoke all on function :"schema".chat_tomar_de_bot(uuid) from public, anon;
grant execute on function :"schema".chat_tomar_de_bot(uuid) to authenticated, service_role;

notify pgrst, 'reload schema';
commit;
