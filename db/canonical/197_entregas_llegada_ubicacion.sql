-- =============================================================================
-- 197 — Hojas de ruta: "Llegué" y ubicación en vivo del delivery. Va después de 196.
--
-- llego_at: el delivery tocó "Llegué" en esa parada (al cliente le llega "ya está afuera").
-- ubic_*:   la última posición del celular del delivery mientras tiene su link abierto; el cliente
--           la ve en el mapa de su seguimiento mientras su pedido está en camino.
-- Aditivo e IDEMPOTENTE.
-- =============================================================================
begin;
set local search_path to :"schema", public;

alter table :"schema".entregas_paradas add column if not exists llego_at timestamptz;
alter table :"schema".entregas_rutas add column if not exists ubic_lat double precision;
alter table :"schema".entregas_rutas add column if not exists ubic_lng double precision;
alter table :"schema".entregas_rutas add column if not exists ubic_precision real;
alter table :"schema".entregas_rutas add column if not exists ubic_at timestamptz;

commit;

notify pgrst, 'reload schema';
