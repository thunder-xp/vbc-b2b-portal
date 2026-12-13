-- Isolated NSUU-001 history fixture only. No checkout, payment or ERP requests.
-- PGAPPNAME=purchase-catalog-disposable psql -X -v ON_ERROR_STOP=1 -f ...
begin;
set local plpgsql.check_asserts = on;
set local statement_timeout = '10s';
set local request.jwt.claim.sub = 'aa500000-0000-4000-8000-000000000002';
set local request.jwt.claims = '{"sub":"aa500000-0000-4000-8000-000000000002","role":"authenticated"}';

do $$
declare
  history constant uuid := 'dee14000-0000-4000-8000-000000000001';
  company constant uuid := 'ba500000-0000-4000-8000-000000000001';
  receipt uuid;
  endpoint oid;
begin
  if current_setting('application_name') <> 'purchase-catalog-disposable'
    or not exists (select 1 from public.partner_order_history
      where id=history and company_id=company and external_1c_order_number='NSUU-001'
        and portal_order_id is null) then
    raise exception 'Disposable order history fixture required';
  end if;
  foreach endpoint in array array[
    'public.get_partner_purchase_catalog_v1(uuid,uuid[],uuid[])'::regprocedure,
    'public.get_partner_order_detail_v3(uuid)'::regprocedure
  ] loop
    assert has_function_privilege('authenticated',endpoint,'execute');
    assert not has_function_privilege('anon',endpoint,'execute');
    assert not has_function_privilege('service_role',endpoint,'execute');
    assert (select 'search_path=""' = any(proconfig)
      from pg_proc where oid=endpoint);
  end loop;
  assert not exists (select 1 from pg_class where oid in (
    'public.partner_order_history'::regclass, 'public.partner_order_history_items'::regclass,
    'public.partner_orders'::regclass, 'public.product_relations'::regclass
  ) and not relrowsecurity);

  insert into public.product_relations (source_product_id,target_product_id,relation_type,
    source_product_external_1c_id,target_product_external_1c_id,source_fingerprint,source_version,synchronized_at)
  select a.id,b.id,'analog',a.external_1c_id,b.external_1c_id,'qa-relation','qa',now()
  from public.catalog_products a join public.catalog_products b on b.sku='QA003' where a.sku='QA002'
  on conflict do nothing;
  insert into public.partner_orders (company_id,submitted_by,submission_key,submission_attempt_id,
    requested_delivery_date,payload_snapshot)
  select company,auth.uid(),gen_random_uuid(),gen_random_uuid(),current_date+3,
    jsonb_build_object('vatIncluded',true,'items',jsonb_agg(jsonb_build_object(
      'sku',sku,'quantity',quantity,'productReference',jsonb_build_object('externalId',external_product_ref),
      'price',jsonb_build_object('amount',unit_price,'currency',currency_code),
      'lineTotal',line_total,'vatAmount',3.20,'vatRatePercent',20)))
  from public.partner_order_history_items where order_history_id=history returning id into receipt;
  update public.partner_order_history set portal_order_id=receipt where id=history;
end;
$$;

set local role authenticated;
do $$
declare
  company constant uuid := 'ba500000-0000-4000-8000-000000000001';
  history constant uuid := 'dee14000-0000-4000-8000-000000000001';
  lines uuid[];
  products uuid[];
  catalog jsonb;
  detail jsonb;
begin
  select array_agg(id),array_agg(product_id) into lines,products
    from public.partner_order_history_items where order_history_id=history;
  catalog := public.get_partner_purchase_catalog_v1(company,products,lines);
  assert jsonb_array_length(catalog)=3;
  assert exists (select 1 from jsonb_array_elements(catalog) card
    where card->>'sku'='QA002' and card->>'can_repeat'='true'
    and card->'analogs' @> '[{"sku":"QA003"}]'::jsonb);
  assert public.get_partner_purchase_catalog_v1(gen_random_uuid(),products,lines)='[]'::jsonb;
  begin
    perform public.get_partner_purchase_catalog_v1(company,products,array_fill(lines[1],array[101]));
    raise exception 'Unbounded batch accepted';
  exception when invalid_parameter_value then null; end;
  detail := public.get_partner_order_detail_v3(history);
  assert detail->'items' = public.get_partner_order_detail_v2(history)->'items';
  assert detail->'documents' = public.get_partner_order_detail_v2(history)->'documents';
  assert (detail->'submission_vat'->(lines[1]::text)->>'amount')::numeric=3.20;
  perform set_config('test.purchase_lines',lines::text,true);
end;
$$;

reset role;
update public.partner_order_history_items set line_total=line_total+1
where order_history_id='dee14000-0000-4000-8000-000000000001';
set local role authenticated;
do $$
begin
  assert public.get_partner_order_detail_v3('dee14000-0000-4000-8000-000000000001')->>'submission_vat' is null;
end;
$$;
reset role;
insert into public.membership_permission_overrides(membership_id,permission_id,effect,created_by)
select m.id,p.id,'deny',m.user_id from public.company_memberships m cross join public.permissions p
where m.user_id=auth.uid() and m.company_id='ba500000-0000-4000-8000-000000000001'
  and p.code in ('pricing.partner_price.view','pricing.retail_price.view','stock.view','orders.manage','purchasing_lists.manage');
set local role authenticated;
do $$
declare
  catalog jsonb := public.get_partner_purchase_catalog_v1('ba500000-0000-4000-8000-000000000001',
    '{}',current_setting('test.purchase_lines')::uuid[]);
  detail jsonb := public.get_partner_order_detail_v3('dee14000-0000-4000-8000-000000000001');
begin
  assert detail is not null and detail#>>'{order,document_total}' is null
    and detail#>>'{items,0,unit_price}' is null and detail->>'submission_vat' is null;
  assert jsonb_array_length(catalog)=3 and not exists (select 1 from jsonb_array_elements(catalog) row
    where row->>'can_repeat'='true' or row->>'can_watch'='true' or row->>'can_view_partner_price'='true'
      or row->>'can_view_stock'='true' or row->>'can_view_retail_price'='true');
  raise notice 'PASS bounded catalog, protected details, exact VAT evidence, approved analogs and denied permissions';
end;
$$;
rollback;
