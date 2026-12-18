-- =============================================================================
-- 194 — Abrir desde el ERP la conversación de WhatsApp de un teléfono (botón Nuevo mensaje).
--
-- Con un número vinculado por QR (puente Baileys, receta 171) el negocio le puede escribir a
-- cualquiera sin plantillas. Omnicanal solo abría chats que empezaba el cliente: acá se suma
-- abrir (o crear) desde el ERP la conversación de un teléfono, para que "WhatsApp" en la Agenda,
-- Mis entregas y Recompra lleve al chat del sistema en vez de al WhatsApp del celular.
--
--   chat_whatsapp_qr()                 → id del canal por QR activo de la empresa (o null).
--   chat_iniciar(p_telefono, p_nombre) → id de la conversación: crea contacto y conversación si
--                                        no existían, reabre la cerrada, deja la ventana abierta
--                                        y se la asigna a quien la abre si no tenía asesor.
--
-- Aditivo e IDEMPOTENTE. Va después de 193. (En clientes que ya la tenían como 906 vuelve a correr igual: create or replace.)
-- =============================================================================
begin;
set local search_path to :"schema", public;

create or replace function :"schema".chat_whatsapp_qr()
returns uuid language sql stable security definer set search_path = :"schema", public as $fn$
  select id from chat_canales
   where empresa_id = empresa_actual() and activo and proveedor = 'baileys'
   order by created_at
   limit 1;
$fn$;

create or replace function :"schema".chat_iniciar(p_telefono text, p_nombre text default null)
returns uuid language plpgsql security definer set search_path = :"schema", public as $fn$
declare
  v_yo uuid;
  v_canal uuid;
  v_tel text := regexp_replace(coalesce(p_telefono, ''), '[^0-9]', '', 'g');
  v_contacto uuid;
  v_conv uuid;
begin
  select id into v_yo from usuarios where auth_user_id = auth.uid() and empresa_id = empresa_actual() and activo limit 1;
  if v_yo is null then raise exception 'Sin permiso' using errcode = '42501'; end if;
  -- Paraguay por defecto: "0981 123 456" → 595981123456 (como numeroWa del reparto).
  if v_tel like '0%' then v_tel := '595' || substr(v_tel, 2); end if;
  if length(v_tel) < 8 then raise exception 'Teléfono inválido'; end if;
  v_canal := chat_whatsapp_qr();
  if v_canal is null then raise exception 'No hay un WhatsApp por QR conectado'; end if;

  insert into chat_contactos (empresa_id, telefono, nombre)
  values (empresa_actual(), v_tel, nullif(trim(p_nombre), ''))
  on conflict (empresa_id, telefono) where telefono is not null
    do update set nombre = coalesce(chat_contactos.nombre, excluded.nombre), updated_at = now()
  returning id into v_contacto;

  insert into chat_conversaciones (empresa_id, canal_id, contacto_id)
  values (empresa_actual(), v_canal, v_contacto)
  on conflict (canal_id, contacto_id) do update set updated_at = now()
  returning id into v_conv;

  update chat_conversaciones
     set estado = case when estado = 'cerrada' then 'abierta' else estado end,
         ventana_expira_at = now() + interval '100 years',
         bot_atiende = false,
         asignado_id = coalesce(asignado_id, v_yo),
         asignada_at = case when asignado_id is null then now() else asignada_at end,
         updated_at = now()
   where id = v_conv;
  return v_conv;
end;
$fn$;

revoke all on function :"schema".chat_whatsapp_qr() from public, anon;
grant execute on function :"schema".chat_whatsapp_qr() to authenticated, service_role;
revoke all on function :"schema".chat_iniciar(text, text) from public, anon;
grant execute on function :"schema".chat_iniciar(text, text) to authenticated, service_role;

notify pgrst, 'reload schema';
commit;
