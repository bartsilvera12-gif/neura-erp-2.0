-- =============================================================================
-- 204 — Hojas de ruta: comentarios para el delivery. Va después de 196.
--
-- La tienda le deja comentarios al delivery desde Caja › Pedidos de WhatsApp › Hojas de ruta: uno para
-- toda la ruta ("pasá primero por el depósito") y uno por entrega ("tocar timbre del costado"). El
-- delivery los ve en su página.
-- Aditivo e IDEMPOTENTE.
-- =============================================================================
begin;
set local search_path to :"schema", public;

alter table :"schema".entregas_rutas add column if not exists comentario text check (comentario is null or length(comentario) <= 500);
alter table :"schema".entregas_paradas add column if not exists comentario text check (comentario is null or length(comentario) <= 500);

commit;

notify pgrst, 'reload schema';
