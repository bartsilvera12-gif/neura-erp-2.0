-- =============================================================================
-- Autoimpresor: el aviso de datos faltantes salía roto (11-dic-2026).
-- Al activar el autoimpresor sin timbrado / establecimiento / rango, guardar_autoimpresor (61, 101)
-- juntaba los faltantes con  v_err := v_err || 'Timbrado obligatorio.'  y Postgres leía el texto
-- como un array: el usuario veía "malformed array literal: «Timbrado obligatorio.»" en vez de la
-- lista. Se cambia por array_append, en su lugar y sin redefinir la función entera (la 101 ya la
-- había parchado igual). IDEMPOTENTE: si ya está corregida no hace nada.
-- =============================================================================

begin;
set local search_path to :"schema", public;

do $do$
declare
  v_def text := pg_get_functiondef('guardar_autoimpresor(jsonb)'::regprocedure);
  v_nuevo text;
begin
  v_nuevo := regexp_replace(v_def, 'v_err := v_err \|\| (''[^'']*'');', 'v_err := array_append(v_err, \1);', 'g');
  if v_nuevo <> v_def then execute v_nuevo; end if;
  if position('v_err := v_err ||' in pg_get_functiondef('guardar_autoimpresor(jsonb)'::regprocedure)) > 0 then
    raise exception 'Receta 191: guardar_autoimpresor no tiene el patrón esperado';
  end if;
end;
$do$;

commit;
