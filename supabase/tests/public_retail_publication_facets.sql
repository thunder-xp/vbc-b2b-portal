-- Isolated/local database only. Exercise the real publish boundary, no live ERP data.
begin;
set local statement_timeout = '15s';
do $test$
declare
  pub uuid := gen_random_uuid();
  a text := 'property_11111111-1111-4111-8111-111111111111';
  b text := 'property_22222222-2222-4222-8222-222222222222';
  filters jsonb := jsonb_build_object(a,array['blue','blue'], b,array['8']);
  facets jsonb;
  products jsonb;
  bad boolean := false;
  r text;
begin
  foreach r in array array['anon','authenticated','service_role'] loop
    if has_table_privilege(r, 'private.retail_index_attributes', 'select,insert,update,delete')
      or has_table_privilege(r, 'private.retail_base_facets', 'select,insert,update,delete')
      or has_table_privilege(r, 'private.retail_index_products', 'select,insert,update,delete')
      or has_table_privilege(r, 'private.retail_index_publications', 'select,insert,update,delete')
      or has_function_privilege(r, 'private.build_retail_index(uuid)', 'execute')
      or has_function_privilege(r, 'private.retail_counts(uuid,text,text,jsonb,text)', 'execute')
      or has_function_privilege(r, 'private.retail_matches(uuid,jsonb)', 'execute')
      or has_function_privilege(r, 'private.index_published_retail()', 'execute')
    then raise exception 'Unexpected direct privilege for %', r; end if;
  end loop;
  insert into public.public_retail_publications(id,status,checksum_sha256,source_product_count,eligible_product_count)
    values(pub,'building',repeat('a',64),4,4);
  insert into public.public_retail_products(publication_id,public_id,slug,sku,name_ru,category_path,
    retail_price_amount,retail_price_currency,retail_price_effective_at,availability,search_document,specifications)
  select pub,gen_random_uuid(),'test-'||i,'QA-'||i,'Тест '||i,
    '[{"slug":"parent"},{"slug":"child"},{"slug":"child"}]'::jsonb,
    100+i,'MDL',now(),stock,'test-'||i,
    jsonb_build_array(jsonb_build_object('key',a,'labelRu','Цвет','labelRo','Culoare','value',colour),
                      jsonb_build_object('key',a,'labelRu','Цвет','labelRo','Culoare','value',colour),
                      jsonb_build_object('key',b,'labelRu','Размер','value',size))
  from (values (1,'red','8','in_stock'),(2,'blue','8','in_stock'),
    (3,'blue','4','available_to_order'),(4,'red','8','in_stock')) t(i,colour,size,stock);

  begin
    perform public.publish_public_retail_candidate(pub, repeat('b',64));
  exception when check_violation then bad := true;
  end;
  if not bad or exists(select from private.retail_index_publications where publication_id=pub)
    then raise exception 'Failed candidate leaked'; end if;

  begin
    perform public.publish_public_retail_candidate(pub,repeat('a',64));
    if not exists(select from private.retail_index_publications where publication_id=pub)
      then raise exception 'Missing transactional index'; end if;
    raise sqlstate 'PT001';
  exception when sqlstate 'PT001' then null;
  end;
  if exists(select from private.retail_index_publications where publication_id=pub)
    or not exists(select from public.public_retail_publications where id=pub and status='building')
    then raise exception 'Interrupted publication was not atomic'; end if;

  perform public.publish_public_retail_candidate(pub, repeat('a',64));
  perform private.build_retail_index(pub);
  if (select count(*) from private.retail_index_attributes where publication_id=pub) <> 8
    then raise exception 'Duplicated attributes on retry'; end if;
  facets := public.list_public_retail_facets_v2('child',null,null,'{}','ro',1);
  if facets <> public.list_public_retail_facets_v2(null,null,null,'{}','ro',1)
    or not facets @> jsonb_build_array(jsonb_build_object('key',a,'label','Culoare','coverage',4),
      jsonb_build_object('key',b,'label','Размер','coverage',4))
    then raise exception 'Base facet counts or fallback labels changed'; end if;
  facets := public.list_public_retail_facets_v2('parent',null,null,filters,'ru',1);
  if not facets @> jsonb_build_array(
    jsonb_build_object('key',a,'coverage',3,'values','[{"value":"red","count":2},{"value":"blue","count":1}]'::jsonb),
    jsonb_build_object('key',b,'coverage',2,'values','[{"value":"8","count":1}]'::jsonb))
    then raise exception 'Own-filter exclusion or selected-value retention failed'; end if;
  products := public.list_public_retail_products_v6('ru','child',null,null,filters,null,24,0,365);
  if products->>'totalCount' <> '1' or products#>>'{items,0,sku}' <> 'QA-2'
    then raise exception 'Filtered listing does not match facets'; end if;
  if public.list_public_retail_facets_v2('missing',null,null,'{}','ru',1) <> '[]'::jsonb
    then raise exception 'Other publication data leaked'; end if;
  if not public.list_public_retail_facets_v2(null,null,'in_stock',filters,'ru',1)
    @> jsonb_build_array(jsonb_build_object('key',b,'coverage',1))
    then raise exception 'Availability filter ignored'; end if;
end
$test$;
set local role anon;
select 1 / (jsonb_array_length(public.list_public_retail_facets_v2()) = 2)::integer;
select 1 / ((public.list_public_retail_products_v6()->>'totalCount')::int = 4)::integer;
rollback;
