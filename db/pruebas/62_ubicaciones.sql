-- Stock por pasillo / estante (receta 193): traslados internos y descuento automático al vender.
do $$
declare
  p uuid := pg_temp.producto('Ubicaciones', 5000);
  dep uuid := pg_temp.fx('dep_a');
  pas uuid;
  e1 uuid;
  e2 uuid;
  r jsonb;
  sin_ubicar numeric;
begin
  pas := (guardar_ubicacion(jsonb_build_object('deposito_id', dep, 'nombre', 'P1'))->>'id')::uuid;
  e1 := (guardar_ubicacion(jsonb_build_object('deposito_id', dep, 'parent_id', pas, 'nombre', 'E1'))->>'id')::uuid;
  e2 := (guardar_ubicacion(jsonb_build_object('deposito_id', dep, 'parent_id', pas, 'nombre', 'E2'))->>'id')::uuid;

  perform pg_temp.comprar(p, 10, 1000);
  r := ubicacion_contenido(dep, null);
  perform pg_temp.igual('compra: entra Sin ubicar',
    (select (x->>'cantidad')::numeric from jsonb_array_elements(r) x where (x->>'producto_id')::uuid = p), 10);

  r := trasladar_ubicacion(jsonb_build_object('deposito_id', dep, 'desde_id', null, 'hacia_id', e1,
    'items', jsonb_build_array(jsonb_build_object('producto_id', p, 'cantidad', 6))));
  perform pg_temp.ok('traslado: devuelve número TU-', r->>'numero' like 'TU-%', r::text);
  perform pg_temp.igual('traslado: llega al estante 1', (select cantidad from stock_ubicaciones where producto_id = p and ubicacion_id = e1), 6);
  perform pg_temp.igual('traslado: el stock del depósito no cambia', pg_temp.stock(p), 10);

  perform trasladar_ubicacion(jsonb_build_object('deposito_id', dep, 'desde_id', e1, 'hacia_id', e2,
    'items', jsonb_build_array(jsonb_build_object('producto_id', p, 'cantidad', 2))));
  perform pg_temp.igual('estante a estante: queda en el 1', (select cantidad from stock_ubicaciones where producto_id = p and ubicacion_id = e1), 4);
  perform pg_temp.igual('estante a estante: llega al 2', (select cantidad from stock_ubicaciones where producto_id = p and ubicacion_id = e2), 2);

  r := ubicacion_contenido(dep, pas);
  perform pg_temp.igual('pasillo: muestra lo de sus estantes',
    (select sum((x->>'cantidad')::numeric) from jsonb_array_elements(r) x where (x->>'producto_id')::uuid = p), 6);

  perform pg_temp.rechaza('no se mueve más de lo que hay',
    format($q$select trasladar_ubicacion('{"deposito_id": "%s", "desde_id": "%s", "hacia_id": "%s", "items": [{"producto_id": "%s", "cantidad": 99}]}')$q$, dep, e1, e2, p),
    'no alcanza');
  perform pg_temp.rechaza('Sin ubicar no se pasa de lo que queda suelto',
    format($q$select trasladar_ubicacion('{"deposito_id": "%s", "hacia_id": "%s", "items": [{"producto_id": "%s", "cantidad": 5}]}')$q$, dep, e1, p),
    'no alcanza');
  perform pg_temp.rechaza('origen y destino iguales',
    format($q$select trasladar_ubicacion('{"deposito_id": "%s", "desde_id": "%s", "hacia_id": "%s", "items": [{"producto_id": "%s", "cantidad": 1}]}')$q$, dep, e1, e1, p),
    'distinto');
  perform pg_temp.rechaza('no se desactiva un estante con mercadería',
    format($q$select guardar_ubicacion('{"id": "%s", "deposito_id": "%s", "parent_id": "%s", "nombre": "E1", "activo": false}')$q$, e1, dep, pas),
    'mercadería');

  -- Vender 7 de 10: 4 sueltos alcanzan para 4; los otros 3 salen de los estantes (el que tiene menos primero).
  perform pg_temp.vender(p, 7);
  perform pg_temp.igual('venta: baja el stock del depósito', pg_temp.stock(p), 3);
  perform pg_temp.igual('venta: lo ubicado nunca supera el stock',
    (select sum(cantidad) from stock_ubicaciones where producto_id = p and deposito_id = dep), 3);
  perform pg_temp.igual('venta: vació primero el estante con menos', (select cantidad from stock_ubicaciones where producto_id = p and ubicacion_id = e2), 0);
  perform pg_temp.igual('venta: el resto salió del estante 1', (select cantidad from stock_ubicaciones where producto_id = p and ubicacion_id = e1), 3);
  perform pg_temp.ok('venta: queda anotado el descuento de los estantes',
    exists (select 1 from movimientos_ubicacion where producto_id = p and origen = 'salida_deposito'), '');

  select coalesce(sum(sd.cantidad), 0) - coalesce((select sum(cantidad) from stock_ubicaciones where producto_id = p and deposito_id = dep), 0)
    into sin_ubicar from stock_depositos sd where sd.producto_id = p and sd.deposito_id = dep;
  perform pg_temp.igual('venta: Sin ubicar queda en cero', sin_ubicar, 0);
exception when others then
  perform pg_temp.ok('ubicaciones: el escenario se cortó', false, sqlerrm);
end $$;
