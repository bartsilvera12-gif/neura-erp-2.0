-- =============================================================================
-- 195 — WhatsApp por QR: sin ventana de 24 h también en chats que empezaron desde el celular.
--
-- La receta 171 deja la ventana abierta para los canales 'baileys', pero solo cuando entra un
-- mensaje del cliente. Si la conversación la creó el puente con mensajes mandados desde el propio
-- celular (from_me), ventana_expira_at quedaba en null y la bandeja pedía plantilla, que por QR no
-- existe. Ahora el trigger corre con cualquier mensaje (menos notas), y se corrigen las que ya están.
--
-- Aditivo e IDEMPOTENTE. Va después de 194.
-- =============================================================================
begin;
set local search_path to :"schema", public;

drop trigger if exists trg_chat_mensaje_qr_ventana on :"schema".chat_mensajes;
create trigger trg_chat_mensaje_qr_ventana after insert on :"schema".chat_mensajes
  for each row when (new.tipo <> 'nota')
  execute function :"schema".tg_chat_mensaje_qr_ventana();

update :"schema".chat_conversaciones c
   set ventana_expira_at = now() + interval '100 years'
  from :"schema".chat_canales ca
 where ca.id = c.canal_id and ca.proveedor = 'baileys'
   and (c.ventana_expira_at is null or c.ventana_expira_at < now() + interval '50 years');

commit;
