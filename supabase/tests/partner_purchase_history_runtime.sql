-- Isolated campaign_intent_fixture.sql only. No requests to 1C or checkout.
-- PGAPPNAME=purchase-history-disposable psql -X -v ON_ERROR_STOP=1 -f ...
begin;
set local plpgsql.check_asserts = on;
set local request.jwt.claim.sub = 'aa500000-0000-4000-8000-000000000002';
set local request.jwt.claims = '{"sub":"aa500000-0000-4000-8000-000000000002","role":"authenticated"}';

do $$
declare
  company constant uuid := 'ba500000-0000-4000-8000-000000000001';
  partner constant uuid := 'aa500000-0000-4000-8000-000000000002';
  buyer constant uuid := 'ab880000-0000-4000-8000-000000000099';
  item constant uuid := 'ca500000-0000-4000-8000-000000000001';
  project uuid;
  order_key uuid;
  doc uuid;
  endpoints oid[];
begin
  if current_setting('application_name') <> 'purchase-history-disposable'
    or not exists (select 1 from public.company_memberships where company_id=company and user_id=partner)
    or not exists (select 1 from public.catalog_products where id=item and sku='160016') then
    raise exception 'Disposable campaign fixture required';
  end if;
  select array_agg(p.oid) into endpoints from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname in (
      'get_partner_order_history_page_v2', 'get_partner_previously_purchased_products_v6');
  assert cardinality(endpoints) = 2;
  assert not exists (select from pg_proc p where p.oid = any(endpoints) and (
    not p.prosecdef or not coalesce('search_path=""' = any(p.proconfig),false)
    or has_function_privilege('anon',p.oid,'execute')
    or has_function_privilege('service_role',p.oid,'execute')
    or not has_function_privilege('authenticated',p.oid,'execute')));
  assert not exists (select from pg_class where oid in ('public.partner_order_history'::regclass,
    'public.partner_order_history_items'::regclass) and not relrowsecurity);

  insert into auth.users(id,aud,role,email,created_at,updated_at)
    values (buyer,'authenticated','authenticated','history-buyer@example.test',now(),now());
  insert into public.user_profiles(id,email,full_name,status,user_type)
    values (buyer,'history-buyer@example.test','History Buyer','active','partner');
  insert into public.company_memberships(user_id,company_id,role_id,status,approved_by,approved_at)
    select buyer,company,id,'active',partner,now() from public.roles where code='partner_buyer';
  insert into public.membership_permission_overrides(membership_id,permission_id,effect,created_by)
    select m.id,p.id,'deny',partner from public.company_memberships m cross join public.permissions p
    where m.user_id=buyer and m.company_id=company and p.code in ('orders.manage','pricing.partner_price.view');
  insert into public.carts(company_id,created_by,status,project_name)
    values (company,partner,'converted','Fixture Alpha') returning id into project;
  for n in 1..9 loop
    if n in (1,3,8,9) then
      insert into public.partner_orders(company_id, submitted_by, submission_key, submission_attempt_id,
        requested_delivery_date, payload_snapshot, status, integration_status, submitted_at, external_1c_date,
        external_1c_ref,external_1c_number,cart_id)
      values (company,partner,gen_random_uuid(),gen_random_uuid(),current_date,'{}',
        'submitted','confirmed',now(),now(),'ab880000-0000-4000-8000-00000000000'||n,
        'XPH-'||n,case when n=1 then project end)
      returning id into order_key;
    end if;
    if n=9 then
      update public.partner_orders set authoritative_presence='confirmed_missing_from_1c' where id=order_key;
    end if;
    if n>7 then continue; end if;
    insert into public.partner_order_history(company_id,portal_order_id,external_1c_order_ref,
      external_1c_order_number,one_c_document_date,one_c_last_synced_at,one_c_posted,one_c_state_code,
      one_c_deletion_mark,partner_visible,hidden_reason,document_total,currency_code,origin_type)
    values (company,case when n=1 then order_key end,'ab880000-0000-4000-8000-00000000000'||n,
      'XPH-'||n,now()-case n when 7 then interval '50 days' else n*interval '1 day' end,now(),n<>5,
      case when n=6 then 'open' else 'completed' end,n=3,n<>3,case when n=3 then 'deleted_in_1c' end,
      12.5,'USD',case when n=4 then 'internal_1c' else 'legacy_b2b' end)
    returning id into order_key;
    insert into public.partner_order_history_items(order_history_id,line_number,product_id,
      external_product_ref,sku,product_name,quantity,unit_price,line_total)
    select order_key,line,item,'33333333-3333-4333-8333-333333333331','XPH-OLD-1','XPH-A Camera',line,5,line*5
      from generate_series(1,case when n=1 then 2 else 1 end) line;
    if n=2 then
      insert into public.partner_order_history_items(order_history_id,line_number,external_product_ref,
        sku,product_name,quantity,unit_price,line_total)
      values (order_key,2,gen_random_uuid()::text,'XPH-OLD-2','XPH-Z Discontinued',40,1,40);
    end if;
    if n=1 then
      insert into public.partner_documents(source_system,source_document_id,company_id,
        document_type,title,retrieval_mode)
      values ('onec',gen_random_uuid()::text,company,'invoice','Fixture invoice','metadata_only')
        returning id into doc;
      insert into public.partner_document_orders(document_id,order_history_id) values (doc,order_key);
    end if;
  end loop;
end;
$$;

set local role authenticated;
do $$
declare
  company constant uuid := 'ba500000-0000-4000-8000-000000000001';
  other_company constant uuid := 'ba500000-0000-4000-8000-000000000002';
  yesterday date := ((now()-interval '1 day') at time zone 'Europe/Chisinau')::date;
  result jsonb;
  expected_documents integer;
begin
  begin
    perform public.get_partner_order_history_page_v2(other_company);
    raise exception 'Cross-company list accepted';
  exception when insufficient_privilege then null; end;
  begin
    perform public.get_partner_previously_purchased_products_v6(other_company);
    raise exception 'Cross-company purchase accepted';
  exception when insufficient_privilege then null; end;
  begin
    perform public.get_partner_previously_purchased_products_v6(company,p_limit=>null);
    raise exception 'Unbounded page accepted';
  exception when invalid_parameter_value then null; end;
  result := public.get_partner_order_history_page_v2(company,'all','XPH-1',yesterday,yesterday);
  expected_documents := case when public.has_permission(company,'documents.view_accounting') then 1 else 0 end;
  assert result->>'total'='1' and result#>>'{items,0,project_name}'='Fixture Alpha'
    and (result#>>'{items,0,document_count}')::int=expected_documents, result::text;
  assert public.get_partner_order_history_page_v2(company,'all','XPH-3')->>'total'='0','Hidden receipt restored';
  assert public.get_partner_order_history_page_v2(company,'all','XPH-5')->>'total'='0','Internal number exposed';
  assert public.get_partner_order_history_page_v2(company,'all','XPH-9')->>'total'='0','Missing receipt restored';
  assert public.get_partner_order_history_page_v2(company,'processing','XPH-8')#>>'{items,0,portal_fallback}'='true';
  assert public.get_partner_order_history_page_v2(company,'open','XPHOLD1')->>'total'='1';
  result := public.get_partner_previously_purchased_products_v6(company,p_search=>'XPHOLD',p_period_days=>30,
    p_sort=>'frequent',p_limit=>1);
  assert result->>'totalCount'='2' and jsonb_array_length(result->'items')=1
    and result#>>'{items,0,purchase_count}'='2'
    and (result#>>'{items,0,total_quantity}')::numeric=4
    and (result#>>'{items,0,last_quantity}')::numeric=3, result::text;
  result := public.get_partner_previously_purchased_products_v6(company,p_search=>'XPHOLD',p_period_days=>60,
    p_sort=>'name',p_limit=>1,p_offset=>1);
  assert result#>>'{items,0,sku}'='XPH-OLD-2' and result#>>'{items,0,id}' is null, result::text;
  result := public.get_partner_previously_purchased_products_v6(company,p_search=>'XPHOLD',p_period_days=>60);
  assert result#>>'{items,0,purchase_count}'='3', result::text;
  raise notice 'PASS history permissions, document isolation, receipt suppression, search, dates, pagination, distinct order count and quantities';
end;
$$;

set local request.jwt.claim.sub = 'ab880000-0000-4000-8000-000000000099';
set local request.jwt.claims = '{"sub":"ab880000-0000-4000-8000-000000000099","role":"authenticated"}';
do $$
declare
  company constant uuid := 'ba500000-0000-4000-8000-000000000001';
  result jsonb := public.get_partner_order_history_page_v2(company,'all','XPH-1');
begin
  assert result->>'total'='1' and result#>>'{items,0,project_name}' is null
    and result#>>'{items,0,document_count}'='0' and result#>>'{items,0,document_total}' is null
    and result#>>'{items,0,currency_code}' is null, result::text;
  assert public.get_partner_order_history_page_v2(company,'processing','XPH-8')->>'total'='0';
  assert public.get_partner_previously_purchased_products_v6(company,p_search=>'XPHOLD')->>'totalCount'='2';
  raise notice 'PASS employee can read authorized purchases without private carts, prices, invoices or portal receipts';
end;
$$;

reset role;
insert into public.membership_permission_overrides(membership_id,permission_id,effect,created_by)
  select m.id,p.id,'deny','aa500000-0000-4000-8000-000000000002'
  from public.company_memberships m cross join public.permissions p
  where m.user_id=auth.uid() and m.company_id='ba500000-0000-4000-8000-000000000001' and p.code='orders.view';
set local role authenticated;
do $$
declare company constant uuid := 'ba500000-0000-4000-8000-000000000001';
begin
  begin
    perform public.get_partner_order_history_page_v2(company);
    raise exception 'Employee without orders.view saw history';
  exception when insufficient_privilege then null; end;
  begin
    perform public.get_partner_previously_purchased_products_v6(company);
    raise exception 'Employee without orders.view saw purchases';
  exception when insufficient_privilege then null; end;
  raise notice 'PASS orders.view explicit deny';
end;
$$;
rollback;
