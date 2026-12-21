-- =============================================================================
-- 200 — Bot vendedor: seguimiento automático por etapa del embudo. Va después de 199.
--
-- Cada 5 minutos el servidor revisa los prospectos del embudo del bot que no contestan y les manda
-- hasta 2 seguimientos por etapa (de 9 a 21 h); si siguen sin contestar, pasan a Perdido (y el pedido
-- sin pago se anula). Se prende por empresa con bot_vendedor_config.seguimiento_activo.
--
-- crm_prospectos.seg_*: en qué va el seguimiento del prospecto.
--   seg_etapa / seg_ref: la etapa y el último mensaje del cliente a los que se refiere (si cambian, vuelve a 0)
--   seg_n: cuántos seguimientos se mandaron · seg_ultimo_at: el último · seg_proximo_at: cuándo toca el próximo
-- Aditivo e IDEMPOTENTE.
-- =============================================================================
begin;
set local search_path to :"schema", public;

alter table :"schema".bot_vendedor_config add column if not exists seguimiento_activo boolean not null default false;

alter table :"schema".crm_prospectos add column if not exists seg_etapa text;
alter table :"schema".crm_prospectos add column if not exists seg_ref timestamptz;
alter table :"schema".crm_prospectos add column if not exists seg_n smallint not null default 0;
alter table :"schema".crm_prospectos add column if not exists seg_ultimo_at timestamptz;
alter table :"schema".crm_prospectos add column if not exists seg_proximo_at timestamptz;
create index if not exists crm_pros_seguimiento_idx on :"schema".crm_prospectos (empresa_id, etapa)
  where first_conversation_id is not null and etapa in ('BIENVENIDA', 'NEGOCIANDO', 'DATOS_ENTREGA', 'FALTA_COMPROBANTE');

commit;

notify pgrst, 'reload schema';
