-- =============================================================================
-- 199 — CRM: el embudo que arma solo el bot vendedor. Va después de 34 (CRM) y 172 (bot vendedor).
--
-- crm_etapas_bot(empresa) crea las etapas que usa el bot (por código):
--   BIENVENIDA        el cliente no pasó del saludo del bot
--   NEGOCIANDO        hizo consultas después del saludo
--   DATOS_ENTREGA     ya eligió qué lleva; faltan datos para la entrega
--   FALTA_COMPROBANTE el pedido está registrado y falta la foto del comprobante
--   CERRADO           pagó (comprobante verificado o aprobado a mano) — ganado
--   PERDIDO           (a mano) no compró
-- Con esas etapas, el bot crea el prospecto de cada chat y lo va moviendo; si no existen, no hace nada.
-- Aditivo e IDEMPOTENTE.
-- =============================================================================
begin;
set local search_path to :"schema", public;

create or replace function :"schema".crm_etapas_bot(p_empresa uuid)
returns void language plpgsql security definer set search_path = :"schema", public as $fn$
begin
  insert into crm_etapas (empresa_id, codigo, nombre, color, orden, es_ganado, es_perdido, activo) values
    (p_empresa, 'BIENVENIDA',        'Bienvenida',            'gray',   1, false, false, true),
    (p_empresa, 'NEGOCIANDO',        'Negociando',            'blue',   2, false, false, true),
    (p_empresa, 'DATOS_ENTREGA',     'Datos de entrega',      'violet', 3, false, false, true),
    (p_empresa, 'FALTA_COMPROBANTE', 'Falta comprobante',     'amber',  4, false, false, true),
    (p_empresa, 'CERRADO',           'Cerrado',               'green',  5, true,  false, true),
    (p_empresa, 'PERDIDO',           'Perdido',               'red',    6, false, true,  true)
  on conflict (empresa_id, codigo) do update set activo = true;
  -- Las de fábrica (Lead, Contactado…) se esconden si no tienen prospectos.
  update crm_etapas e set activo = false
   where e.empresa_id = p_empresa and e.codigo in ('LEAD', 'CONTACTADO', 'NEGOCIACION', 'GANADO')
     and not exists (select 1 from crm_prospectos p where p.empresa_id = p_empresa and p.etapa = e.codigo);
end;
$fn$;
revoke all on function :"schema".crm_etapas_bot(uuid) from public, anon, authenticated;
grant execute on function :"schema".crm_etapas_bot(uuid) to service_role;

commit;
