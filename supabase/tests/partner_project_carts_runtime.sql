-- Run after campaign_intent_fixture.sql in an isolated local database.
-- PGAPPNAME=partner-project-carts-disposable psql -X -v ON_ERROR_STOP=1 -f ...
-- All orders and campaign mutations are transactional SQL fixtures. No ERP
-- request, payment operation, external API or permanent test data is needed.
begin;
set local plpgsql.check_asserts = on;

do $$
declare
  partner constant uuid := 'aa500000-0000-4000-8000-000000000002';
  teammate constant uuid := 'aa500000-0000-4000-8000-000000000009';
  company constant uuid := 'ba500000-0000-4000-8000-000000000001';
  promo constant uuid := 'fa510000-0000-4000-8000-000000000001';
  endpoints oid[];
begin
  if current_setting('application_name') <> 'partner-project-carts-disposable'
    or not exists (select 1 from public.carts where company_id = company and created_by = partner) then
    raise exception 'Requires disposable campaign fixture';
  end if;
  select array_agg(p.oid) into endpoints from pg_proc p
  where p.pronamespace = 'public'::regnamespace and p.proname in (
    'get_partner_cart_workspace','manage_partner_project_cart','transfer_partner_cart_item',
    'add_partner_cart_item_checked','add_partner_cart_items_checked',
    'add_commercial_campaign_item_to_cart_checked','complete_commercial_campaign_bundle_checked'
  );
  assert cardinality(endpoints) = 7;
  assert not exists (select 1 from pg_proc p where p.oid = any(endpoints) and (
    not has_function_privilege('authenticated', p.oid, 'execute')
    or has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('service_role', p.oid, 'execute')
    or not p.prosecdef or not coalesce('search_path=""' = any(p.proconfig), false)
  )), 'RPC grants or search path changed';
  assert not exists (select 1 from pg_class c where c.oid in ('public.carts'::regclass, 'public.cart_items'::regclass)
    and (not c.relrowsecurity or has_table_privilege('authenticated', c.oid, 'insert,update,delete'))), 'RLS weakened';
  insert into auth.users(id, aud, role, email, created_at, updated_at)
    values (teammate, 'authenticated', 'authenticated', 'cart-teammate@example.test', now(), now());
  insert into public.user_profiles(id, email, full_name, status, user_type)
    values (teammate, 'cart-teammate@example.test', 'Test teammate', 'active', 'partner');
  insert into public.company_memberships(user_id, company_id, role_id, status, approved_by, approved_at)
    select teammate, company_id, role_id, 'active', approved_by, now()
    from public.company_memberships where user_id = partner and company_id = company;
  perform set_config('request.jwt.claim.sub', 'aa500000-0000-4000-8000-000000000001', true);
  if (select status from public.commercial_campaigns where id = promo) = 'draft' then
    perform public.publish_commercial_campaign(promo, gen_random_uuid());
  end if;
  perform set_config('test.promo_item', (select id::text from public.commercial_campaign_items where campaign_id = promo), true);
end;
$$;

set local role anon;
do $$
begin
  perform public.get_partner_cart_workspace('ba500000-0000-4000-8000-000000000001');
  raise exception 'Anonymous workspace was accepted';
exception when insufficient_privilege then
  raise notice 'PASS RLS, authenticated-only RPC grants, search paths, anonymous rejection';
end;
$$;

set local role authenticated;
set local request.jwt.claim.sub = 'aa500000-0000-4000-8000-000000000009';
set local request.jwt.claims = '{"sub":"aa500000-0000-4000-8000-000000000009","role":"authenticated"}';
do $$
declare
  company constant uuid := 'ba500000-0000-4000-8000-000000000001';
  workspace jsonb;
  created public.cart_items;
begin
  assert public.get_partner_cart_workspace(company) = '{"carts":[],"active_cart_id":null}'::jsonb;
  assert not exists (select 1 from public.carts where company_id = company);
  begin
    perform public.get_partner_cart_workspace('ba500000-0000-4000-8000-000000000002');
    raise exception 'Cross-company access accepted';
  exception when insufficient_privilege then null; end;
  perform public.manage_partner_project_cart(company, 'create', null, 'First');
  workspace := public.get_partner_cart_workspace(company);
  assert jsonb_array_length(workspace->'carts') = 2 and (workspace#>>'{carts,0,is_default}')::boolean;
  created := public.add_partner_cart_item_checked(company, 'ca500000-0000-4000-8000-000000000001',
    1, (workspace->>'active_cart_id')::uuid);
  perform set_config('test.teammate_cart', created.cart_id::text, true);
  perform set_config('test.teammate_item', created.id::text, true);
end;
$$;

set local request.jwt.claim.sub = 'aa500000-0000-4000-8000-000000000002';
set local request.jwt.claims = '{"sub":"aa500000-0000-4000-8000-000000000002","role":"authenticated"}';
do $$
declare
  company constant uuid := 'ba500000-0000-4000-8000-000000000001';
  product constant uuid := 'ca500000-0000-4000-8000-000000000001';
  foreign_cart uuid := current_setting('test.teammate_cart')::uuid;
  foreign_item uuid := current_setting('test.teammate_item')::uuid;
  promo_item uuid := current_setting('test.promo_item')::uuid;
  workspace jsonb := public.get_partner_cart_workspace(company);
  main uuid := (workspace->>'active_cart_id')::uuid;
  first_project uuid;
  second_project uuid;
  original_items jsonb;
  line public.cart_items;
  campaign_line uuid;
  submitted public.partner_orders;
  replay public.partner_orders;
  project uuid;
  other uuid;
  before_other jsonb;
  version bigint;
  submission_key uuid;
  fingerprint text;
  price jsonb;
  exchange public.commercial_exchange_rates;
  item jsonb;
  payload jsonb;
  mdl numeric;
  external_ref text;
  delivery date := current_date + 2;
begin
  assert jsonb_array_length(workspace->'carts') = 1 and (workspace#>>'{carts,0,is_default}')::boolean;
  assert not exists (select 1 from public.carts where id = foreign_cart)
    and not exists (select 1 from public.cart_items where id = foreign_item);
  begin
    perform public.manage_partner_project_cart(company, 'rename', foreign_cart, 'Denied');
    raise exception 'Same-company teammate cart modified';
  exception when no_data_found then null; end;
  begin
    perform public.manage_partner_project_cart(company, 'archive', main, null, true);
    raise exception 'Default cart archived';
  exception when check_violation then null; end;
  begin
    perform public.manage_partner_project_cart(company, 'create', null, repeat('x',81));
    raise exception 'Long name accepted';
  exception when check_violation then null; end;
  select jsonb_agg(to_jsonb(i) order by i.id) into original_items from public.cart_items i where cart_id = main;
  perform public.manage_partner_project_cart(company, 'create', null, '  First  ');
  first_project := (public.get_partner_cart_workspace(company)->>'active_cart_id')::uuid;
  assert (select project_name = 'First' from public.carts where id = first_project);
  perform public.manage_partner_project_cart(company, 'rename', first_project, 'Alpha');
  perform public.manage_partner_project_cart(company, 'create', null, 'Beta');
  second_project := (public.get_partner_cart_workspace(company)->>'active_cart_id')::uuid;
  assert first_project <> main and second_project <> first_project;
  begin
    perform public.transfer_partner_cart_item(company, foreign_item, main, 'move');
    raise exception 'Foreign item moved';
  exception when no_data_found then null; end;
  for n in 1..5 loop
    begin
      case n
        when 1 then perform public.add_partner_cart_item_checked(company, product, 1, first_project);
        when 2 then perform public.add_partner_cart_item_checked(company, product, 1, null);
        when 3 then perform public.add_partner_cart_items_checked(company, '[]', main);
        when 4 then perform public.add_commercial_campaign_item_to_cart_checked(company, promo_item, 1, 1, gen_random_uuid(), main);
        when 5 then perform public.complete_commercial_campaign_bundle_checked(company, gen_random_uuid(), 1, gen_random_uuid(), main);
      end case;
      raise exception 'Stale operation accepted %', n;
    exception when sqlstate 'PT409' then assert sqlerrm = 'CART_CONTEXT_CHANGED'; end;
  end loop;
  assert public.get_active_cart_unit_count(company) = 0;
  raise notice 'PASS user/company isolation, main protection, first use, rename and stale tab rejection';

  -- Previous application build still writes only the selected cart.
  line := public.add_partner_cart_item(company, product, 1);
  assert line.cart_id = second_project;
  perform public.add_partner_cart_items_checked(company, jsonb_build_array(jsonb_build_object(
    'product_id',product,'quantity',1)), second_project);
  assert public.get_active_cart_unit_count(company) = 2;
  perform public.transfer_partner_cart_item(company, line.id, first_project, 'copy');
  perform public.set_partner_cart_item_quantity(line.id, 1);
  perform public.transfer_partner_cart_item(company, line.id, first_project, 'move');
  assert public.get_active_cart_unit_count(company) = 0;
  assert (select quantity = 3 from public.cart_items where cart_id = first_project);
  line := public.add_partner_cart_item_checked(company, product, 2, second_project);
  begin
    perform public.transfer_partner_cart_item(company, line.id, second_project, 'move');
    raise exception 'Transfer to active source accepted';
  exception when no_data_found then null; end;
  campaign_line := (public.add_commercial_campaign_item_to_cart_checked(
    company, promo_item, 1, 1, gen_random_uuid(), second_project)->>'cartItemId')::uuid;
  perform public.transfer_partner_cart_item(company, campaign_line, first_project, 'move');
  assert (select count(*) = 2 from public.cart_items where cart_id = first_project and product_id = product);
  assert (select quantity = 1 and campaign_publication_version = 1 from public.cart_items
    where cart_id = first_project and commercial_source = 'CAMPAIGN' and campaign_item_id = promo_item);
  perform public.manage_partner_project_cart(company, 'select', first_project);
  price := public.resolve_partner_cart_prices_v1(first_project, null, true);
  assert exists (select 1 from jsonb_array_elements(price->'items') v where v#>>'{evidence,priceSource}' = 'CAMPAIGN_PROMO');
  perform public.remove_partner_cart_item((select id from public.cart_items
    where cart_id = first_project and commercial_source = 'CAMPAIGN'));
  begin
    perform public.manage_partner_project_cart(company, 'archive', first_project);
    raise exception 'Non-empty archive without confirmation';
  exception when check_violation then assert sqlerrm = 'CART_NOT_EMPTY'; end;
  begin
    perform public.validate_partner_order_submission_v5(second_project, 1, delivery, 'cashless',
      delivery, 'pickup', null, repeat('a',64), '{}', '[]');
    raise exception 'Parked cart entered checkout';
  exception when insufficient_privilege then null; end;
  raise notice 'PASS legacy add, checked batch, copy/merge/move, campaign context/reprice and parked checkout rejection';

  -- Two real v5 order reservations, followed by local SQL confirmation only.
  select * into strict exchange from public.commercial_exchange_rates
    where purpose = 'retail_price_usd_to_mdl' and is_active;
  foreach project in array array[first_project,second_project] loop
    perform public.manage_partner_project_cart(company, 'select', project);
    other := case when project = first_project then second_project else main end;
    select to_jsonb(c) || jsonb_build_object('items', (select jsonb_agg(to_jsonb(i) order by i.id)
      from public.cart_items i where i.cart_id = c.id)) into before_other from public.carts c where c.id = other;
    price := public.resolve_partner_cart_prices_v1(project, null, true)->'items'->0;
    mdl := round((price#>>'{evidence,sourceAmount}')::numeric * exchange.rate, 0);
    select intent_version into version from public.carts where id = project;
    item := jsonb_build_object(
      'cart_item_id',price->'cartItemId','product_id',product,'external_product_ref',product,
      'external_characteristic_ref','00000000-0000-0000-0000-000000000000',
      'external_unit_ref','99999999-9999-4999-8999-999999999999',
      'external_vat_rate_ref','99999999-9999-4999-8999-999999999999','product_name','Fixture','sku','160016',
      'quantity',price->'quantity','partner_unit_price',mdl,'currency_code','MDL','line_total',mdl*(price->>'quantity')::int,
      'source_unit_price',price#>'{evidence,sourceAmount}','source_currency_code','USD','applied_exchange_rate',exchange.rate,
      'exchange_rate_id',exchange.id,'exchange_rate_purpose',exchange.purpose,'exchange_rate_source_type',exchange.source_type,
      'exchange_rate_effective_at',exchange.effective_at,'exchange_rate_published_at',exchange.published_at,
      'effective_price_evidence',price->'evidence');
    payload := jsonb_build_object(
      'partnerCompanyReference',jsonb_build_object('externalId','11111111-1111-4111-8111-111111111111'),
      'priceTypeReference',jsonb_build_object('externalId','23cb93ec-3eb5-11f0-8d8a-7239d3b7bd5c'),
      'contractReference',jsonb_build_object('externalId','22222222-2222-4222-8222-222222222222'),
      'currencyReference',jsonb_build_object('externalId','55555555-5555-4555-8555-555555555555'),
      'currency','MDL','paymentMethod','cashless','pricingMode','rate_999_default','paymentIntent','pay_later',
      'plannedPaymentDate',delivery::text,'fulfillmentMethod','pickup','documentTotal',item->'line_total',
      'items',jsonb_build_array(jsonb_build_object('productReference',jsonb_build_object('externalId',product),
        'quantity',price->'quantity','price',jsonb_build_object('amount',mdl,'currency','MDL'),'lineTotal',item->'line_total')));
    submission_key := gen_random_uuid();
    fingerprint := repeat(md5(submission_key::text), 2);
    submitted := public.begin_partner_order_submission_v5(project,version,submission_key,gen_random_uuid(),
      delivery,'cashless',delivery,'pickup',null,fingerprint,payload,jsonb_build_array(item));
    replay := public.begin_partner_order_submission_v5(project,version,submission_key,gen_random_uuid(),
      delivery,'cashless',delivery,'pickup',null,fingerprint,payload,jsonb_build_array(item));
    assert replay.id = submitted.id and submitted.cart_id = project;
    if project = first_project then
      -- A missing ERP response must leave this project locked and intact.
      submitted := public.fail_partner_order_submission(submitted.id, 'unknown', 'TEST', 'Local reconciliation');
      assert submitted.integration_status = 'reconciliation_required';
      assert (select status = 'submitting' from public.carts where id = project);
      assert exists (select 1 from public.cart_items where cart_id = project);
    end if;
    begin
      perform public.manage_partner_project_cart(company, 'select', other);
      raise exception 'Selection changed during submission';
    exception when sqlstate 'PT409' then null; end;
    external_ref := gen_random_uuid()::text;
    submitted := public.complete_partner_order_submission_v2(submitted.id,external_ref,'TEST',now(),
      'test',(item->>'line_total')::numeric,'MDL');
    assert submitted.status = 'submitted' and submitted.payload_snapshot = payload;
    replay := public.complete_partner_order_submission_v2(submitted.id,external_ref,'TEST',now(),
      'test',(item->>'line_total')::numeric,'MDL');
    assert replay.id = submitted.id and jsonb_array_length(public.get_partner_cart_workspace(company)->'carts') = 3;
    assert not exists (select 1 from public.cart_items where cart_id = project);
    assert (select status = 'converted' from public.carts where id = project);
    assert (select project_name = case when project = first_project then 'Alpha' else 'Beta' end
      from public.carts where id = (public.get_partner_cart_workspace(company)->>'active_cart_id')::uuid);
    assert public.get_active_cart_unit_count(company) = 0;
    assert before_other = (select to_jsonb(c) || jsonb_build_object('items', (select jsonb_agg(to_jsonb(i) order by i.id)
      from public.cart_items i where i.cart_id = c.id)) from public.carts c where c.id = other);
  end loop;
  assert (select count(*) = 2 from public.partner_orders where cart_id in (first_project,second_project));
  assert original_items is not distinct from (select jsonb_agg(to_jsonb(i) order by i.id) from public.cart_items i where cart_id = main);
  raise notice 'PASS two independent v5 checkouts, replay, unknown reconciliation, project retention and unchanged other carts';
end;
$$;

reset role;
set local request.jwt.claim.sub = 'aa500000-0000-4000-8000-000000000001';
set local request.jwt.claims = '{"sub":"aa500000-0000-4000-8000-000000000001","role":"authenticated"}';
do $$
begin
  perform public.pause_commercial_campaign('fa510000-0000-4000-8000-000000000001', 'Isolated project cart test');
  perform public.publish_commercial_campaign('fa510000-0000-4000-8000-000000000003', gen_random_uuid());
end;
$$;

set local role authenticated;
set local request.jwt.claim.sub = 'aa500000-0000-4000-8000-000000000002';
set local request.jwt.claims = '{"sub":"aa500000-0000-4000-8000-000000000002","role":"authenticated"}';
do $$
declare
  company constant uuid := 'ba500000-0000-4000-8000-000000000001';
  ws jsonb := public.get_partner_cart_workspace(company);
  project uuid := (ws->>'active_cart_id')::uuid;
  main uuid := (ws#>>'{carts,0,id}')::uuid;
  component uuid;
begin
  perform public.complete_commercial_campaign_bundle_checked(company,
    'fa510000-0000-4000-8000-000000000003',1,gen_random_uuid(),project);
  select id into strict component from public.cart_items where cart_id = project order by id limit 1;
  begin
    perform public.transfer_partner_cart_item(company, component, main, 'move');
    raise exception 'Partial bundle accepted';
  exception when check_violation then assert sqlerrm = 'CART_ITEM_LINKED'; end;
  perform public.manage_partner_project_cart(company, 'archive', project, null, true);
  assert public.get_partner_cart_workspace(company)->>'active_cart_id' = main::text;
  assert (select count(*) = 2 from public.cart_items where cart_id = project);
  raise notice 'PASS fixed bundle intact, confirmed archive retains items and returns to main';
end;
$$;
rollback;
