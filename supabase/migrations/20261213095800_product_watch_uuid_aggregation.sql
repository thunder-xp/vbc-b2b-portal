begin;

-- PostgreSQL has no built-in min(uuid). Both reductions are planned even
-- when the active cart set is empty, failing the entire watcher batch.
-- Keep the existing function, recipient filters and grants. Use the canonical
-- text representation to select one deterministic cart, then restore uuid.
do $migration$
declare
  body text := pg_get_functiondef('public.process_partner_product_transitions(uuid,integer)'::regprocedure);
begin
  if position('min(cart.id) as cart_id' in body) = 0 or position('min(source.cart_id) as cart_id' in body) = 0 then
    raise exception 'Unexpected product notification watcher projection definition';
  end if;
  body := replace(body, 'min(cart.id) as cart_id', 'min(cart.id::text)::uuid as cart_id');
  body := replace(body, 'min(source.cart_id) as cart_id', 'min(source.cart_id::text)::uuid as cart_id');
  execute body;
end
$migration$;

commit;
