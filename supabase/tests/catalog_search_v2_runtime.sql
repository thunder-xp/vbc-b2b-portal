-- Local only. Run after readiness-browser setup, search_v2_sample.sql and
-- search_v2_retail_sample.sql with psql -v ON_ERROR_STOP=1. No lasting writes.
begin;
do $$
begin
  if not exists (select from auth.users where email = 'b2b-qa-partner@example.test')
    or not exists (select from public.catalog_products where id=md5('QA001')::uuid and sku='QA001')
    or not exists (select from public.public_retail_products where sku='QA001' and retail_price_currency='MDL') then
    raise exception 'Search V2 local fixtures required';
  end if;
  if exists (
    select from pg_proc p
    where p.pronamespace = 'private'::regnamespace and p.proname like 'catalog_search_%'
      and (has_function_privilege('anon',p.oid,'execute')
        or has_function_privilege('authenticated',p.oid,'execute'))
  ) then raise exception 'Search internals accessible to clients'; end if;
  if private.catalog_search_rank(private.catalog_search_plan('IPC-4MP-001','{}'),
      'X001','IPC-4MP-001',null,null,null,null,'[]') is distinct from 0
     or private.catalog_search_rank(private.catalog_search_plan('IPCHDW2441TS','{}'),
      'X002','DH-IPC-HDW2441T-S',null,null,null,null,'[]') is distinct from 1
  then raise exception 'A model fragment was misread as a specification'; end if;
end $$;

-- Only an active, explicitly sourced relation may confirm an analog. A product
-- sharing part of the name does not get a relationship from a search match.
insert into public.product_relations(source_product_id,target_product_id,relation_type,
  source_product_external_1c_id,target_product_external_1c_id,source_fingerprint,
  source_version,is_active,synchronized_at)
select a.id,b.id,'analog',a.external_1c_id,b.external_1c_id,
  md5(a.sku||b.sku),'qa-v2',b.sku='QA002',now()
from public.catalog_products a cross join public.catalog_products b
where a.sku='QA001' and b.sku in ('QA002','QA003')
on conflict (source_product_id,target_product_id,relation_type) do nothing;

set local role anon;
do $$
declare
  result jsonb;
  facets jsonb;
  prices jsonb := '{"price_min":["1002"],"price_max":["1004"]}';
begin
  begin
    perform public.catalog_partner_page_v12('ba500000-0000-4000-8000-000000000001',p_search=>'QA001');
    raise exception 'Anonymous partner page allowed';
  exception when insufficient_privilege then null; end;
  result := public.list_public_retail_products_v6(p_locale=>'ro',p_search=>'IPCHDW2441TS')->'items'->0;
  if result->>'sku' is distinct from 'QA001' or result#>>'{price,currency}' is distinct from 'MDL'
    or (result#>>'{price,amount}')::numeric is distinct from 1001 or result->>'availability' is distinct from 'in_stock'
    or result::text ~* 'partner_price|partnerPrice|company_id|companyId|quantity|warehouse|margin|cost_price|search_rank|relevance'
  then raise exception 'Unexpected public item shape or price'; end if;

  result := public.list_public_retail_products_v6(p_search=>'IP камера',p_facets=>prices);
  facets := public.list_public_retail_facets_v2(p_search=>'IP камера',p_facets=>prices);
  if result->>'totalCount' is distinct from '3'
    or not jsonb_path_query_array(result,'$.items[*].sku') @> '["QA002","QA003","QA004"]'
    or jsonb_array_length(facets) <> 3 or exists (
      select from jsonb_array_elements(facets) f where f->>'coverage' is distinct from '3')
  then raise exception 'Retail range or facet coverage incorrect'; end if;
  result := public.list_public_retail_products_v6(p_search=>'Cameră IP 4MP 2,8 mm');
  if result->>'totalCount' is distinct from '2'
    or not jsonb_path_query_array(result,'$.items[*].sku') @> '["QA001","QA019"]'
  then raise exception 'Retail projection ignored structured data'; end if;
  result := public.list_public_retail_products_v6(p_search=>'HDD');
  if result->>'totalCount' is distinct from '2'
    or not jsonb_path_query_array(result,'$.items[*].sku') @> '["QA008","QA009"]'
  then raise exception 'Disk accessory, recorder or SSD matched HDD'; end if;
end $$;
reset role;

set local request.jwt.claim.sub='aa500000-0000-4000-8000-000000000002';
set local role authenticated;
do $$
declare
  company uuid := 'ba500000-0000-4000-8000-000000000001';
  other_company uuid := 'ba500000-0000-4000-8000-000000000002';
  result jsonb;
  prices jsonb := '{"price_min":["52"],"price_max":["54"]}';
  mp text := 'property_42aecb86-8fc1-11ec-ba8b-7239d3b7bd5c';
  lens text := 'property_4da82782-90a0-11ec-ba8b-7239d3b7bd5c';
begin
  begin
    perform public.catalog_partner_page_v12(other_company,p_search=>'QA001');
    raise exception 'Cross-company results allowed';
  exception when insufficient_privilege then null; end;
  begin
    perform public.catalog_partner_facets_v7(other_company,p_filters=>prices);
    raise exception 'Cross-company facets allowed';
  exception when insufficient_privilege then null; end;

  result := public.catalog_partner_page_v12(company,p_search=>'IP камера',p_filters=>prices);
  if result->>'totalCount' is distinct from '3'
     or not jsonb_path_query_array(result,'$.items[*].sku') @> '["QA002","QA003","QA004"]'
     or (select sum(product_count) from public.catalog_partner_facets_v7(company,
         p_search=>'IP камера',p_filters=>prices) where attribute_key=mp) is distinct from 3
  then raise exception 'Partner range or facet counts incorrect'; end if;

  result := public.catalog_partner_page_v12(company,p_search=>'IP камера',
    p_filters=>jsonb_build_object(mp,array['8','2'],lens,array['2.8'],'price_min',array['53']));
  if result->>'totalCount' is distinct from '2'
    or not jsonb_path_query_array(result,'$.items[*].sku') @> '["QA003","QA004"]'
  then raise exception 'OR within a facet / AND between facets incorrect'; end if;
  result := public.catalog_partner_page_v12(company,p_search=>'IP камера',
    p_filters=>jsonb_build_object('min_'||mp,array['3,9'],'max_'||mp,array['4.1'],'min_'||lens,array['3']));
  if result->>'totalCount' is distinct from '1' or result#>>'{items,0,sku}' is distinct from 'QA002'
  then raise exception 'Bounded numeric facets failed'; end if;
  begin
    perform public.catalog_partner_page_v12(company,p_filters=>'{"price_min":["1 USD"]}');
    raise exception 'Malformed range accepted';
  exception when invalid_parameter_value then null; end;
  if (select array_agg(target_product_id) from public.get_partner_product_relations(md5('QA001')::uuid)
      where relation_type='analog') is distinct from array[md5('QA002')::uuid]
  then raise exception 'Confirmed analog missing or unsupported relation shown'; end if;
end $$;
reset role;

-- Give the same fixture user an explicit price denial. Counts and sorting
-- must never disclose that price, even when the caller supplies filters.
insert into public.membership_permission_overrides(membership_id,permission_id,effect,created_by)
select m.id,p.id,'deny',m.user_id
from public.company_memberships m cross join public.permissions p
where m.user_id=auth.uid() and p.code='pricing.partner_price.view';

set local role authenticated;
do $$
declare
  company uuid := 'ba500000-0000-4000-8000-000000000001';
  result jsonb;
begin
  result := public.catalog_partner_page_v12(company,p_search=>'QA001',p_sort=>'price_asc');
  if result->>'totalCount' is distinct from '1' or result#>>'{items,0,partner_price_amount}' is not null
  then raise exception 'Price denial not respected'; end if;
  begin
    perform public.catalog_partner_page_v12(company,p_filters=>'{"price_max":["52"]}');
    raise exception 'Unauthorized price filter accepted';
  exception when insufficient_privilege then null; end;
  begin
    perform public.catalog_partner_facets_v7(company,p_filters=>'{"price_min":["52"]}');
    raise exception 'Unauthorized price facet counts allowed';
  exception when insufficient_privilege then null; end;
  raise notice 'PASS search roles, isolation, range filters, facets, strict attributes and confirmed relations';
end $$;
rollback;
