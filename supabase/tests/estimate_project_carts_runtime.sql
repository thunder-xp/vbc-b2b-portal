-- Isolated local campaign_intent_fixture.sql only. No checkout or order writes.
begin;
set local plpgsql.check_asserts = on;
set local request.jwt.claim.sub = 'aa500000-0000-4000-8000-000000000002';
set local request.jwt.claims = '{"sub":"aa500000-0000-4000-8000-000000000002","role":"authenticated"}';

do $$
declare
  company constant uuid := 'ba500000-0000-4000-8000-000000000001';
  partner constant uuid := 'aa500000-0000-4000-8000-000000000002';
  endpoint constant oid := 'public.transfer_estimate_to_project_cart(uuid,uuid,integer,uuid,uuid,text,jsonb)'::regprocedure;
  foreign_cart uuid;
  project uuid;
  lines jsonb;
  candidate record;
begin
  if current_setting('application_name') <> 'estimate-project-carts-disposable'
    or not exists (select 1 from public.company_memberships where user_id = partner and company_id = company) then
    raise exception 'Run only on the disposable campaign fixture';
  end if;
  assert has_function_privilege('authenticated', endpoint, 'execute')
    and not has_function_privilege('anon', endpoint, 'execute')
    and not has_function_privilege('service_role', endpoint, 'execute')
    and (select prosecdef and 'search_path=""' = any(proconfig) from pg_proc where oid = endpoint);
  assert not has_function_privilege('authenticated', 'public.transfer_estimate_to_cart_v2(uuid,uuid,jsonb)', 'execute');
  assert not has_function_privilege('authenticated', 'public.merge_estimate_products_into_cart(uuid,uuid,uuid,jsonb,uuid,jsonb)', 'execute');
  assert not has_function_privilege('authenticated', 'private.transfer_estimate_to_current_cart(uuid,uuid,integer,uuid,uuid,jsonb)', 'execute');
  assert has_function_privilege('authenticated', 'public.transfer_estimate_to_cart_v4(uuid,integer,uuid,jsonb)', 'execute');
  assert has_function_privilege('authenticated', 'public.transfer_accepted_estimate_to_cart_v3(uuid,uuid,integer,uuid,jsonb)', 'execute');
  assert not exists (select 1 from pg_class where oid in ('public.carts'::regclass, 'public.cart_items'::regclass,
    'public.estimate_cart_conversions'::regclass) and not relrowsecurity);

  insert into public.carts(company_id,created_by,status,project_name)
    values ('ba500000-0000-4000-8000-000000000002','aa500000-0000-4000-8000-000000000003','parked','Other company')
    returning id into foreign_cart;
  perform set_config('qa.foreign_cart', foreign_cart::text, true);
  perform public.manage_partner_project_cart(company, 'create', null, 'Source');
  project := (public.get_partner_cart_workspace(company)->>'active_cart_id')::uuid;
  perform set_config('qa.source', project::text, true);
  lines := '[]'::jsonb;
  for candidate in
    select distinct on (p.id) p.id, price.price_amount amount, price.updated_at
    from public.catalog_products p join public.product_prices price on price.product_id = p.id
    join public.partner_companies c on c.id = company and c.external_1c_price_type_id = price.external_1c_price_type_id
    where p.is_visible and p.is_active and price.currency = 'USD' and price.currency_status = 'resolved'
      and price.is_published and price.is_active and price.price_amount > 0
      and (price.company_id is null or price.company_id = company) and price.valid_from <= now()
      and (price.valid_to is null or price.valid_to >= now())
    order by p.id, price.valid_from desc, price.id limit 2
  loop
    perform public.add_partner_cart_item_checked(company, candidate.id, 2, project);
    lines := lines || jsonb_build_array(jsonb_build_object(
      'product_id', candidate.id, 'position', jsonb_array_length(lines)+1, 'quantity', 2, 'currency_code', 'USD',
      'partner_price', candidate.amount, 'converted_price', candidate.amount, 'snapshot_at', candidate.updated_at,
      'exchange_rate', 1, 'exchange_rate_date', candidate.updated_at::date));
  end loop;
  assert jsonb_array_length(lines) = 2, 'Two active fixture products required';
  insert into public.product_stock_totals(product_id,physical_quantity,available_quantity,synced_at,last_seen_sync_id,freshness_state,is_published)
    values ((lines#>>'{0,product_id}')::uuid,1,1,now(),gen_random_uuid(),'authoritative',true)
    on conflict(product_id) do update set physical_quantity = 1, reserved_quantity = 0, available_quantity = 1,
      is_published = true, freshness_state = 'authoritative';
  perform set_config('qa.lines', lines::text, true);
  perform public.manage_partner_project_cart(company, 'create', null, 'Destination');
end;
$$;

set local role authenticated;
do $$
declare
  company constant uuid := 'ba500000-0000-4000-8000-000000000001';
  project uuid := current_setting('qa.source')::uuid;
  foreign_cart uuid := current_setting('qa.foreign_cart')::uuid;
  lines jsonb := current_setting('qa.lines')::jsonb;
  destination uuid := (public.get_partner_cart_workspace(company)->>'active_cart_id')::uuid;
  create_key uuid := gen_random_uuid();
  transfer_key uuid := gen_random_uuid();
  draft public.estimates;
  again public.estimates;
  products jsonb;
  chosen jsonb;
  receipt jsonb;
  replay jsonb;
  carts_before integer;
begin
  assert destination <> project and not exists(select 1 from public.carts where id = foreign_cart);
  draft := public.create_estimate_from_cart(project, 'Magazin', 'USD', lines, create_key);
  again := public.create_estimate_from_cart(project, 'Magazin', 'USD', lines, create_key);
  assert draft.id = again.id and (public.get_partner_cart_workspace(company)->>'active_cart_id')::uuid = destination;
  assert (select sum(quantity) from public.cart_items where cart_id = project) = 4;
  select jsonb_agg(jsonb_build_object('line_id', i.id, 'product_id', i.product_id, 'requested_quantity', i.quantity::integer,
    'current_price', i.source_unit_price, 'currency_code', i.source_currency_code) order by i.position)
    into products from public.estimate_items i where i.estimate_id = draft.id;
  assert jsonb_array_length(products) = 2;
  chosen := jsonb_build_array(products->0);
  carts_before := jsonb_array_length(public.get_partner_cart_workspace(company)->'carts');
  begin
    perform public.transfer_estimate_to_project_cart(draft.id,null,draft.revision,gen_random_uuid(),foreign_cart,null,chosen);
    raise exception 'Cross-company destination was accepted';
  exception when no_data_found or insufficient_privilege then null; end;
  begin
    perform public.transfer_estimate_to_project_cart(draft.id,null,draft.revision,gen_random_uuid(),null,'Bad price',
      jsonb_set(chosen,'{0,current_price}','-1'));
    raise exception 'Forged price was accepted';
  exception when sqlstate 'PT409' then null; end;
  begin
    perform public.transfer_estimate_to_project_cart(draft.id,null,draft.revision,gen_random_uuid(),null,'Bad quantity',
      jsonb_set(chosen,'{0,requested_quantity}','3'));
    raise exception 'Forged quantity was accepted';
  exception when sqlstate 'PT409' then null; end;
  begin
    perform public.transfer_estimate_to_project_cart(draft.id,null,draft.revision+1,gen_random_uuid(),null,'Stale',chosen);
    raise exception 'Stale revision was accepted';
  exception when sqlstate 'PT409' then null; end;
  begin
    perform public.transfer_estimate_to_project_cart(draft.id,gen_random_uuid(),draft.revision,gen_random_uuid(),null,'Bad version',chosen);
    raise exception 'Unaccepted version was accepted';
  exception when sqlstate 'PT409' then null; end;
  assert jsonb_array_length(public.get_partner_cart_workspace(company)->'carts') = carts_before;
  assert (public.get_partner_cart_workspace(company)->>'active_cart_id')::uuid = destination;
  receipt := public.transfer_estimate_to_project_cart(draft.id,null,draft.revision,transfer_key,null,'Magazin',chosen);
  replay := public.transfer_estimate_to_project_cart(draft.id,null,draft.revision,transfer_key,null,'Magazin',chosen);
  assert (replay->>'repeated')::boolean and replay->>'cartId' = receipt->>'cartId';
  assert (receipt->>'addedProducts')::int = 1 and (receipt->>'catalogLines')::int = 1;
  assert (receipt->>'partiallyAvailable')::int = 1 and (receipt->>'demandCaptured')::int = 1;
  assert jsonb_array_length(public.get_partner_cart_workspace(company)->'carts') = carts_before + 1;
  assert (select sum(quantity) from public.cart_items where cart_id = (receipt->>'cartId')::uuid) = 2;
  begin
    perform public.transfer_estimate_to_project_cart(draft.id,null,draft.revision,transfer_key,destination,null,products);
    raise exception 'Request key replay changed the destination';
  exception when unique_violation then null; end;
  receipt := public.transfer_estimate_to_project_cart(draft.id,null,draft.revision,gen_random_uuid(),destination,null,products);
  assert (receipt->>'cartId')::uuid = destination and (receipt->>'addedProducts')::int = 2;
  assert (public.get_partner_cart_workspace(company)->>'active_cart_id')::uuid = destination;
  replay := public.transfer_estimate_to_project_cart(draft.id,null,draft.revision,gen_random_uuid(),destination,null,products);
  assert (replay->>'addedProducts')::int = 0;
  assert (replay->>'demandCaptured')::int = 0;
  assert (select sum(quantity) from public.cart_items where cart_id = destination and commercial_source = 'STANDARD') = 4;
  assert (select count(*) from public.cart_item_sources where cart_id = destination and source_estimate_id = draft.id) = 2;
  begin
    perform public.transfer_estimate_to_cart_v4(draft.id,draft.revision,gen_random_uuid(),chosen);
    raise exception 'Legacy caller accepted partial selection';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.transfer_accepted_estimate_to_cart_v3(draft.id,gen_random_uuid(),draft.revision,gen_random_uuid(),products);
    raise exception 'Legacy caller accepted unapproved version';
  exception when sqlstate 'PT409' then null; end;
  receipt := public.transfer_estimate_to_cart_v4(draft.id,draft.revision,gen_random_uuid(),products);
  assert (receipt->>'cartId')::uuid = destination and (receipt->>'addedProducts')::int = 0;
  assert (select sum(quantity) from public.cart_items where cart_id = destination) = 4;
  perform set_config('qa.products', products::text, true);
  perform set_config('qa.version', public.create_estimate_version_v2(
    draft.id,draft.revision,gen_random_uuid(),repeat('b',64),null,null,
    jsonb_build_object('totals',jsonb_build_object('total',draft.total_amount),
      'currencyCode',draft.currency_code,'estimateNumber',draft.estimate_number)
  )#>>'{version,id}', true);
  raise notice 'PASS grants, RLS, ownership, parked import, rollback, selection, creation, replay, delta, provenance';
end;
$$;

-- Only document metadata is a fixture. All status changes and transfers run as
-- the authenticated partner. No delivery, storage upload or order is initiated.
reset role;
insert into public.generated_estimate_documents(
  company_id,estimate_id,estimate_revision,generation_fingerprint,status,prepared_dto,generated_by,version_id
)
select company_id,estimate_id,estimate_revision,repeat('c',64),'ready',customer_proposal_snapshot,created_by,id
from public.estimate_versions where id = current_setting('qa.version')::uuid;

set local role authenticated;
do $$
declare
  version_ref uuid := current_setting('qa.version')::uuid;
  products jsonb := current_setting('qa.products')::jsonb;
  source public.estimates;
  receipt jsonb;
  replay jsonb;
begin
  perform public.transition_estimate_version_v2(version_ref, 'sent', 'printed');
  perform public.transition_estimate_version_v2(version_ref, 'accepted');
  select * into strict source from public.estimates where accepted_version_id = version_ref;
  receipt := public.transfer_accepted_estimate_to_cart_v3(source.id,version_ref,source.revision,gen_random_uuid(),products);
  replay := public.transfer_accepted_estimate_to_cart_v3(source.id,version_ref,source.revision,gen_random_uuid(),products);
  assert (replay->>'repeated')::boolean and replay->>'cartId' = receipt->>'cartId';
  receipt := public.transfer_estimate_to_project_cart(source.id,version_ref,source.revision,gen_random_uuid(),null,
    'Selected accepted equipment',jsonb_build_array(products->0));
  assert (receipt->>'addedProducts')::int = 1;
  assert (select sum(quantity) from public.cart_items where cart_id = (receipt->>'cartId')::uuid) = 2;
  assert (select lifecycle_status from public.estimates where id = source.id) = 'accepted';
  raise notice 'PASS legacy accepted-version replay, checked partial conversion, lifecycle unchanged';
end;
$$;
rollback;
