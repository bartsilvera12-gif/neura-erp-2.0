-- =============================================================================
-- 182 — Pedidos de WhatsApp: aprobar el pago a mano. Va después de 172 y 181.
--
-- En el tablero de Caja › Pedidos de WhatsApp, arrastrar un pedido de "Esperando pago" o "Revisar pago"
-- a "Por preparar" es decir "el pago está bien, lo vi yo" (transfirió y no mandó la captura, o el
-- comprobante no se leyó bien). Queda como comprobante recibido con la verificación marcada a mano:
-- ok = true, manual = true, quién y cuándo. Lo que se había leído del comprobante (si había) se conserva.
-- El aviso al cliente por WhatsApp lo manda el servidor después.
--
-- Aditivo e IDEMPOTENTE.
-- =============================================================================
begin;
set local search_path to :"schema", public;

create or replace function :"schema".pedido_whatsapp_aprobar_pago(p_id uuid)
returns jsonb language plpgsql security definer set search_path = :"schema", public as $fn$
declare
  s record;
  ped pedidos_mostrador;
  v_ver jsonb;
begin
  select * into s from pm_sesion();
  perform exigir_permiso('pedidos_mostrador');
  if not s.s_ve_todos then raise exception 'Los pedidos de WhatsApp los maneja la caja o un supervisor' using errcode = '42501'; end if;
  select * into ped from pedidos_mostrador where id = p_id and empresa_id = s.s_empresa and origen = 'whatsapp' for update;
  if not found then raise exception 'Pedido no encontrado'; end if;
  if ped.estado <> 'whatsapp' then
    raise exception 'El pedido % ya no está esperando (está %)', pm_etiqueta(ped.numero), pm_estado(ped.estado, ped.fecha);
  end if;
  if coalesce(ped.forma_pago, '') <> 'transferencia' then raise exception 'El pedido % se paga al recibir: no hay pago que aprobar', pm_etiqueta(ped.numero); end if;
  if (ped.comprobante_lectura->'verificacion'->>'ok') = 'true' then return pedido_mostrador_json(ped.id); end if;

  v_ver := coalesce(ped.comprobante_lectura->'verificacion', '{}'::jsonb) || jsonb_build_object(
    'ok', true, 'manual', true, 'aprobado_por', s.s_nombre, 'aprobado_at', now());
  update pedidos_mostrador
     set pago_estado = 'comprobante',
         comprobante_lectura = coalesce(comprobante_lectura, '{}'::jsonb) || jsonb_build_object('verificacion', v_ver),
         comprobante_at = coalesce(comprobante_at, now()),
         version = version + 1, updated_at = now()
   where id = ped.id;
  return pedido_mostrador_json(ped.id);
end;
$fn$;
revoke all on function :"schema".pedido_whatsapp_aprobar_pago(uuid) from public, anon;
grant execute on function :"schema".pedido_whatsapp_aprobar_pago(uuid) to authenticated, service_role;

commit;

notify pgrst, 'reload schema';
