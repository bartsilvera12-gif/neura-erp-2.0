-- =============================================================================
-- 202 — Bot vendedor: el número de operación deja de ser obligatorio. Va después de 181.
--
-- Los comprobantes del Sistema Nacional de Pagos (SIPAP, ej. Banco Familiar → Tu Financiera) no
-- muestran número de operación, y el bot rechazaba pagos correctos (P-0029, Multitodo, 22/12).
-- Ahora alcanza con monto, fecha y cuenta de destino. Para no aceptar dos veces la misma captura:
--   · con número de operación: que no esté usado en otro pedido (como antes);
--   · sin número: que no haya otro pedido con el mismo monto, la misma fecha y el mismo titular de origen.
-- IDEMPOTENTE: solo reemplaza pedido_whatsapp_comprobante (misma firma).
-- =============================================================================
begin;
set local search_path to :"schema", public;

create or replace function :"schema".pedido_whatsapp_comprobante(p_empresa uuid, p_id uuid, p_path text, p_mime text, p_lectura jsonb)
returns jsonb language plpgsql security definer set search_path = :"schema", public as $fn$
declare
  p pedidos_mostrador;
  v_cuentas jsonb;
  v_pct integer;
  v_esperado numeric;
  l jsonb := coalesce(p_lectura, '{}'::jsonb);
  v_legible boolean := false;
  v_monto numeric;
  v_fecha date;
  v_ref text;
  v_cta text;
  v_doc text;
  v_tit text;
  v_hoy date := (now() at time zone 'America/Asuncion')::date;
  v_desde date;
  v_monto_ok boolean := false;
  v_fecha_ok boolean := false;
  v_destino boolean := false;
  v_repetida boolean := false;
  v_motivos text[] := '{}';
  v_ok boolean;
  v_ver jsonb;
  d jsonb;
  dc text; da text; dd text; dt text;
  v_palabras int;
  v_coinciden int;
begin
  select * into p from pedidos_mostrador
   where id = p_id and empresa_id = p_empresa and origen = 'whatsapp' and estado <> 'anulado' for update;
  if not found then raise exception 'Pedido no encontrado'; end if;
  select coalesce(cuentas, '[]'::jsonb), coalesce(sena_pct, 100) into v_cuentas, v_pct from bot_vendedor_config where empresa_id = p_empresa;
  v_pct := coalesce(p.sena_pct, v_pct, 100);
  v_esperado := ceil(p.total * v_pct / 100.0);

  if p_lectura is null then
    v_motivos := array['No se pudo leer el comprobante'];
  else
    v_legible := coalesce(l->>'es_comprobante', 'false') = 'true';
    if not v_legible then v_motivos := array['La imagen no parece un comprobante de transferencia']; end if;
    begin v_monto := nullif(regexp_replace(coalesce(l->>'monto', ''), '[^0-9.]', '', 'g'), '')::numeric; exception when others then v_monto := null; end;
    begin v_fecha := nullif(l->>'fecha', '')::date; exception when others then v_fecha := null; end;
    v_ref := nullif(upper(regexp_replace(coalesce(l->>'referencia', ''), '[^A-Za-z0-9]', '', 'g')), '');
    v_cta := pw_digitos(l->>'cuenta_destino');
    v_doc := pw_digitos(l->>'documento_destino');
    v_tit := pw_plano(l->>'titular_destino');
    v_desde := (p.creado_at at time zone 'America/Asuncion')::date - 1;
    v_monto_ok := v_monto is not null and v_monto >= v_esperado;
    v_fecha_ok := v_fecha is not null and v_fecha between v_desde and v_hoy;

    -- ¿La plata fue a una cuenta de la tienda?
    for d in select * from jsonb_array_elements(coalesce(v_cuentas, '[]'::jsonb)) loop
      dc := pw_digitos(d->>'cuenta');
      da := pw_digitos(d->>'alias');
      dd := pw_digitos(d->>'documento');
      dt := pw_plano(d->>'titular');
      if length(v_cta) >= 4 and ((length(dc) >= 4 and right(dc, 4) = right(v_cta, 4)) or (length(da) >= 4 and right(da, 4) = right(v_cta, 4))) then
        v_destino := true;
      -- Si el comprobante trae el número de cuenta, ese número manda: el mismo titular puede tener otra
      -- cuenta en otro banco (pasó: misma persona, Familiar en vez de Basa). Nombre y CI, solo sin cuenta.
      elsif length(v_cta) < 4 and length(v_doc) >= 5 and v_doc = dd then
        v_destino := true;
      elsif length(v_cta) < 4 and length(v_tit) >= 3 and length(dt) >= 3 then
        -- El nombre en cualquier orden: al menos dos palabras del titular (o la única que tenga).
        select count(*), count(*) filter (where position(w in v_tit) > 0) into v_palabras, v_coinciden
          from unnest(string_to_array(dt, ' ')) w where length(w) >= 3;
        if v_palabras > 0 and v_coinciden >= least(2, v_palabras) then v_destino := true; end if;
      end if;
      exit when v_destino;
    end loop;

    if v_ref is not null then
      v_repetida := exists (
        select 1 from pedidos_mostrador o
         where o.empresa_id = p_empresa and o.id <> p.id and o.origen = 'whatsapp' and o.estado <> 'anulado'
           and upper(regexp_replace(coalesce(o.comprobante_lectura->>'referencia', ''), '[^A-Za-z0-9]', '', 'g')) = v_ref);
    elsif v_monto is not null and v_fecha is not null and length(pw_plano(l->>'titular_origen')) >= 3 then
      -- Sin número de operación (SIPAP / Sistema Nacional de Pagos no lo muestra): el mismo monto, la
      -- misma fecha y el mismo titular de origen en otro pedido cuenta como comprobante repetido.
      v_repetida := exists (
        select 1 from pedidos_mostrador o
         where o.empresa_id = p_empresa and o.id <> p.id and o.origen = 'whatsapp' and o.estado <> 'anulado'
           and o.comprobante_lectura->>'fecha' = l->>'fecha'
           and nullif(regexp_replace(coalesce(o.comprobante_lectura->>'monto', ''), '[^0-9.]', '', 'g'), '')::numeric = v_monto
           and pw_plano(o.comprobante_lectura->>'titular_origen') = pw_plano(l->>'titular_origen'));
    end if;

    if v_legible then
      if not v_monto_ok then
        v_motivos := v_motivos || case when v_monto is null then 'No se leyó el monto'
          else format('Monto leído Gs. %s, corresponde Gs. %s%s', replace(to_char(v_monto, 'FM999,999,999,999'), ',', '.'),
                      replace(to_char(v_esperado, 'FM999,999,999,999'), ',', '.'),
                      case when v_pct < 100 then format(' (seña del %s%%)', v_pct) else '' end) end;
      end if;
      if not v_fecha_ok then v_motivos := v_motivos || coalesce('La fecha ' || to_char(v_fecha, 'DD/MM/YYYY') || ' no corresponde al pedido', 'No se leyó la fecha'); end if;
      if not v_destino then v_motivos := v_motivos || 'La cuenta de destino no es una de la tienda'::text; end if;
      if v_repetida then v_motivos := v_motivos || 'Ese comprobante ya se usó en otro pedido'::text; end if;
    end if;
  end if;

  v_ok := v_legible and v_monto_ok and v_fecha_ok and v_destino and not v_repetida;
  v_ver := jsonb_build_object(
    'ok', v_ok, 'legible', v_legible, 'monto', v_monto_ok, 'fecha', v_fecha_ok, 'destino', v_destino,
    'referencia', not v_repetida, 'sin_referencia', v_ref is null, 'repetida', v_repetida,
    'monto_leido', v_monto, 'monto_pedido', p.total, 'monto_esperado', v_esperado, 'sena_pct', v_pct, 'motivos', to_jsonb(v_motivos), 'verificado_at', now());

  update pedidos_mostrador
     set comprobante_path = p_path, comprobante_mime = p_mime,
         comprobante_lectura = l || jsonb_build_object('verificacion', v_ver),
         comprobante_at = now(), pago_estado = 'comprobante', version = version + 1, updated_at = now()
   where id = p.id;
  return pedido_mostrador_json(p_id) || jsonb_build_object('verificacion', v_ver);
end;
$fn$;
revoke all on function :"schema".pedido_whatsapp_comprobante(uuid, uuid, text, text, jsonb) from public, anon, authenticated;
grant execute on function :"schema".pedido_whatsapp_comprobante(uuid, uuid, text, text, jsonb) to service_role;

commit;

notify pgrst, 'reload schema';
