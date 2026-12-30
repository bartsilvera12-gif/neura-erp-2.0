-- =============================================================================
-- 208 — Retiros del delivery: tipo "encomienda". Va después de 206.
--
-- El delivery anota desde su página (y la tienda en Caja › Retiros del delivery) los productos que llevó a
-- la transportadora como encomienda: salen de lo que tiene en mano, igual que una entrega.
--   en mano al cerrar = al empezar + retiró − devolvió − encomiendas ± ajustes − entregó
-- Aditivo e IDEMPOTENTE.
-- =============================================================================
begin;
set local search_path to :"schema", public;

alter table :"schema".entregas_retiros drop constraint if exists entregas_retiros_tipo_check;
alter table :"schema".entregas_retiros add constraint entregas_retiros_tipo_check
  check (tipo in ('retiro', 'devolucion', 'ajuste', 'encomienda'));

commit;

notify pgrst, 'reload schema';
