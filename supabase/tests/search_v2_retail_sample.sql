begin;
-- Local only, after sample.sql. Synthetic MDL price list via the existing publication pipeline.
do $qa$
declare
  publication uuid;
  result jsonb;
  digest text;
begin
  if not exists (select 1 from auth.users where email = 'b2b-qa-partner@example.test')
    or (select count(*) from public.catalog_products where slug like 'v2-%') <> 899
    or exists (select 1 from public.public_retail_publications)
    or exists (select 1 from public.price_types where external_code='UU-000020') then
    raise exception 'Expected pristine local search-v2 QA sample';
  end if;
  insert into public.price_types(external_ref,external_code,name,currency_code,currency_status)
  values ('f2100010-0000-4000-8000-000000000020','UU-000020','Search QA MDL','MDL','resolved');
  insert into public.product_prices(product_id,price_type_id,external_1c_price_type_id,currency,
    price_amount,valid_from,is_active,currency_status,is_published)
  select p.id,pt.id,pt.external_ref,'MDL',1000+right(p.sku,1)::int,now()-interval '1 day',true,'resolved',true
  from public.catalog_products p join public.price_types pt on pt.external_code='UU-000020'
  where p.slug like 'v2-%';
  publication := public.start_public_retail_publication();
  result := public.build_public_retail_candidate(publication);
  select checksum_sha256 into digest from public.public_retail_publications where id=publication;
  if digest is null then raise exception 'Synthetic retail build failed: %', result; end if;
  raise notice '%', public.publish_public_retail_candidate(publication,digest);
end;
$qa$;
analyze public.public_retail_products, public.public_retail_product_identities;

commit;
