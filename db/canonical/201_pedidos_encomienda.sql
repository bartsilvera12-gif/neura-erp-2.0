-- =============================================================================
-- 201 — Pedidos de WhatsApp por transportadora (encomienda). Va después de 172.
--
-- pedidos_mostrador.encomienda: los datos que pide la transportadora, los anota el bot al registrar el
-- pedido (o después, con completar_entrega) y se pueden corregir a mano. Con ellos sale el reporte
-- diario de encomiendas (Caja › Pedidos de WhatsApp › Encomiendas, con su Excel).
--   { transportadora, ciudad, nombre_completo, cedula, retiro: "agencia" | "puerta", agencia, direccion, observacion }
-- null = no va por transportadora (delivery propio o retiro).
-- Aditivo e IDEMPOTENTE.
-- =============================================================================
begin;
set local search_path to :"schema", public;

alter table :"schema".pedidos_mostrador add column if not exists encomienda jsonb;
create index if not exists pedidos_mostrador_encomienda_idx on :"schema".pedidos_mostrador (empresa_id, creado_at desc)
  where encomienda is not null;

commit;

notify pgrst, 'reload schema';
