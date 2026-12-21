-- Run on a QA catalog with an active publication. No business writes.
begin read only;

do $$
declare
  version_fn regprocedure := 'public.get_public_retail_revision_v1()';
  guard_fn regprocedure := 'public.read_public_retail_at_revision_v1(text,text,jsonb)';
  reader regprocedure;
begin
  foreach reader in array array[version_fn, guard_fn] loop
    if not has_function_privilege('anon', reader, 'execute')
       or has_function_privilege('authenticated', reader, 'execute')
       or has_function_privilege('service_role', reader, 'execute')
       or not exists (
         select from pg_proc where oid = reader and provolatile = 's'
           and prosecdef = (reader = version_fn)
           and proconfig @> array['search_path=""']
       )
       or exists (select from pg_proc p, lateral aclexplode(p.proacl) a
                  where p.oid = reader and a.grantee = 0 and a.privilege_type = 'EXECUTE')
    then raise exception 'unexpected revision function security for %', reader; end if;
  end loop;
  if has_table_privilege('anon','public.public_retail_publications','select') then
    raise exception 'publication table must not be readable by anon';
  end if;
end $$;

set local role anon;
do $$
declare
  token text := public.get_public_retail_revision_v1();
  item text;
  expected jsonb;
  received jsonb;
  op text;
  invalid text;
begin
  if token is null then raise exception 'published QA catalog required'; end if;
  foreach invalid in array array[null::text, '', repeat('0',32)] loop
    begin
      perform public.read_public_retail_at_revision_v1(invalid, 'list_public_retail_categories', '{}');
      raise exception 'revision mismatch accepted';
    exception when sqlstate 'PT409' then null;
    end;
  end loop;
  begin
    perform public.read_public_retail_at_revision_v1(token, 'public_retail_publications', '{}');
    raise exception 'unknown operation accepted';
  exception when sqlstate '22023' then null;
  end;
  item := public.list_public_retail_products_v6('ru')->'items'->0->>'slug';
  if item is null then raise exception 'published product required'; end if;
  for op, expected in
    select * from (values
      ('list_public_retail_categories', public.list_public_retail_categories('ru')),
      ('list_public_retail_products_v6', public.list_public_retail_products_v6('ru')),
      ('list_public_retail_hot_products_v3', public.list_public_retail_hot_products_v3('ru')),
      ('list_public_retail_facets_v2', public.list_public_retail_facets_v2(p_locale => 'ru')),
      ('get_public_retail_showcase_v7', public.get_public_retail_showcase_v7('ru', '11111111-1111-4111-8111-111111111111')),
      ('get_public_retail_product', public.get_public_retail_product(item, 'ru')),
      ('list_public_retail_related_products', public.list_public_retail_related_products(item, 'ru')),
      ('list_public_retail_sitemap_inventory', public.list_public_retail_sitemap_inventory())
    ) as samples(operation, reference)
  loop
    received := public.read_public_retail_at_revision_v1(
      token, op, jsonb_build_object('p_locale', 'ru', 'p_rotation_seed', '11111111-1111-4111-8111-111111111111', 'p_slug', item));
    if received is distinct from expected then raise exception 'legacy result differs for %', op; end if;
  end loop;
end $$;
rollback;
