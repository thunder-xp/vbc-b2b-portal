-- Isolated local NSUU-001 history fixture on top of campaign_intent_fixture.sql.
-- PGAPPNAME=order-reorder-disposable psql -X -v ON_ERROR_STOP=1 -f ...
begin;
set local plpgsql.check_asserts = on;
set local statement_timeout = '10s';
do $$
declare
  endpoint oid := 'public.merge_order_reorder_items_into_cart_checked(uuid,uuid,text,jsonb,jsonb,uuid)'::regprocedure;
begin
  if current_setting('application_name') <> 'order-reorder-disposable'
    or not exists (select 1 from public.partner_order_history
      where id = 'dee14000-0000-4000-8000-000000000001' and external_1c_order_number = 'NSUU-001') then
    raise exception 'Requires disposable order history fixture';
  end if;
  assert has_function_privilege('authenticated', endpoint, 'execute');
  assert not has_function_privilege('anon', endpoint, 'execute');
  assert not has_function_privilege('service_role', endpoint, 'execute');
  assert (select prosecdef and 'search_path=""' = any(proconfig) from pg_proc where oid = endpoint);
  assert not exists (select 1 from pg_class where oid in (
    'public.cart_items'::regclass, 'public.carts'::regclass,
    'public.partner_order_history'::regclass, 'public.order_reorder_attempts'::regclass
  ) and (not relrowsecurity or has_table_privilege('authenticated', oid, 'insert,update,delete')));
  perform set_config('test.other_cart', (select id::text from public.carts
    where created_by = 'aa500000-0000-4000-8000-000000000003' and status in ('active','parked') limit 1), true);
end;
$$;

set local role anon;
do $$
begin
  perform public.merge_order_reorder_items_into_cart_checked(null,null,null,null,null,null);
  raise exception 'Anonymous access accepted';
exception when insufficient_privilege then null;
end;
$$;

set local role authenticated;
set local request.jwt.claim.sub = 'aa500000-0000-4000-8000-000000000002';
set local request.jwt.claims = '{"sub":"aa500000-0000-4000-8000-000000000002","role":"authenticated"}';
do $$
declare
  company constant uuid := 'ba500000-0000-4000-8000-000000000001';
  history constant uuid := 'dee14000-0000-4000-8000-000000000001';
  original uuid := (public.get_partner_cart_workspace(company)->>'active_cart_id')::uuid;
  foreign_cart uuid := current_setting('test.other_cart')::uuid;
  target uuid;
  attempt uuid := gen_random_uuid();
  selection jsonb;
  result jsonb;
  existing jsonb;
  started timestamptz;
  other_order uuid;
  stale_cart uuid;
begin
  assert original is not null and foreign_cart is not null;
  select jsonb_agg(to_jsonb(i) order by i.id) into existing from public.cart_items i where cart_id = original;
  select jsonb_agg(jsonb_build_object('line_id', i.id, 'product_id', i.product_id, 'quantity', 2) order by i.id)
    into selection from public.partner_order_history_items i
    where i.order_history_id = history and i.product_id is not null;
  assert jsonb_array_length(selection) >= 2;
  perform public.manage_partner_project_cart(company, 'create', null, 'Repeat test');
  target := (public.get_partner_cart_workspace(company)->>'active_cart_id')::uuid;
  assert target <> original;
  foreach other_order in array array[
    'dee14000-0000-4000-8000-000000000004'::uuid, 'dee14000-0000-4000-8000-000000000005'::uuid
  ] loop
    begin
      perform public.merge_order_reorder_items_into_cart_checked(other_order,attempt,repeat('a',64),selection,'{}',target);
      raise exception 'Foreign or hidden order accepted';
    exception when insufficient_privilege then null; end;
  end loop;
  foreach stale_cart in array array[original, foreign_cart, null] loop
    begin
      perform public.merge_order_reorder_items_into_cart_checked(history,attempt,repeat('a',64),selection,'{}',stale_cart);
      raise exception 'Unexpected target accepted';
    exception when sqlstate 'PT409' then assert sqlerrm = 'CART_CONTEXT_CHANGED'; end;
  end loop;
  begin
    perform public.merge_order_reorder_items_into_cart_checked(history,attempt,repeat('a',64),
      jsonb_set(selection, '{0,product_id}', to_jsonb(gen_random_uuid())), '{}', target);
    raise exception 'Product substitution accepted';
  exception when sqlstate 'PT409' then assert sqlerrm = 'REORDER_PREVIEW_CHANGED'; end;
  assert public.get_active_cart_unit_count(company) = 0;

  started := clock_timestamp();
  result := public.merge_order_reorder_items_into_cart_checked(history,attempt,repeat('a',64),selection,'{}',target);
  raise notice 'Checked repeat % lines % ms', jsonb_array_length(selection), extract(milliseconds from clock_timestamp() - started);
  assert (result->>'cart_id')::uuid = target and (result->>'repeated')::boolean is false;
  assert (result->>'total_unit_count')::bigint = 2 * jsonb_array_length(selection);
  result := public.merge_order_reorder_items_into_cart_checked(history,attempt,repeat('a',64),selection,'{}',target);
  assert (result->>'repeated')::boolean is true;
  assert (result->>'total_unit_count')::bigint = public.get_active_cart_unit_count(company);
  assert public.get_active_cart_unit_count(company) = 2 * jsonb_array_length(selection);
  assert not exists (select 1 from public.cart_items where cart_id = target and commercial_source <> 'STANDARD');
  assert (select count(*) = 1 from public.order_reorder_attempts where request_key = attempt);
  begin
    perform public.merge_order_reorder_items_into_cart_checked(history,gen_random_uuid(),repeat('b',64),
      jsonb_set(selection, '{0,quantity}', '9999'), '{}', target);
    raise exception 'Overflow accepted';
  exception when sqlstate 'PT409' then assert sqlerrm = 'REORDER_QUANTITY_LIMIT'; end;
  perform public.add_partner_cart_item_checked(company, (selection->0->>'product_id')::uuid, 1, target);
  result := public.merge_order_reorder_items_into_cart_checked(history,attempt,repeat('a',64),selection,'{}',target);
  assert (result->>'repeated')::boolean and (result->>'total_unit_count')::bigint = 2 * jsonb_array_length(selection) + 1;
  perform public.manage_partner_project_cart(company, 'select', original);
  begin
    perform public.merge_order_reorder_items_into_cart_checked(history,attempt,repeat('a',64),selection,'{}',original);
    raise exception 'Replay on a different cart accepted';
  exception when unique_violation then null; end;
  assert (select jsonb_agg(to_jsonb(i) order by i.id) from public.cart_items i where cart_id = original)
    is not distinct from existing;
  raise notice 'PASS grants, RLS, order isolation, target checks, overflow, retry, STANDARD-only merge and original cart integrity';
end;
$$;
rollback;
