-- =============================================================================
-- 205 — Bot vendedor: aviso cuando se confirma una venta. Va después de 172.
--
-- Cada venta confirmada (pago verificado por el bot, aprobado en el tablero o con "Cerrar venta") avisa
-- en la campanita del ERP a los administradores, y por WhatsApp (desde el número del bot) a los
-- teléfonos de bot_vendedor_config.aviso_venta_telefonos (separados por coma; vacío = sin WhatsApp).
-- Aditivo e IDEMPOTENTE.
-- =============================================================================
begin;
set local search_path to :"schema", public;

alter table :"schema".bot_vendedor_config add column if not exists aviso_venta_telefonos text;

commit;

notify pgrst, 'reload schema';
