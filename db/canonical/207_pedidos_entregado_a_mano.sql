-- =============================================================================
-- 207 — Pedidos de WhatsApp: "entregado" marcado a mano. Va después de 172 y 196.
--
-- Caja › Pedidos de WhatsApp: cualquier pedido se puede pasar a Entregados (arrastrándolo o con
-- "Marcar entregado" en su detalle), aunque no haya ido con la hoja de ruta del delivery.
-- entregado_at null = no se marcó a mano (lo que marca el delivery sigue saliendo de su ruta).
-- Aditivo e IDEMPOTENTE.
-- =============================================================================
begin;
set local search_path to :"schema", public;

alter table :"schema".pedidos_mostrador add column if not exists entregado_at timestamptz;
alter table :"schema".pedidos_mostrador add column if not exists entregado_por_nombre text;

commit;

notify pgrst, 'reload schema';
