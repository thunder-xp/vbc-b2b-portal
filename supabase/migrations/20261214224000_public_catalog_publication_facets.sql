-- Build from the immutable, validated retail snapshot only. No ERP or partner fields.
-- Use the same transaction lock as publish_public_retail_candidate, including backfill.
set local lock_timeout = '4s';
select pg_advisory_xact_lock(hashtextextended('public_retail_publication', 0));

create table private.retail_index_publications (
  publication_id uuid primary key references public.public_retail_publications(id) on delete cascade
);
create table private.retail_index_products (
  publication_id uuid not null references private.retail_index_publications on delete cascade,
  product_id uuid not null,
  categories text[] not null,
  availability text not null,
  primary key (publication_id, product_id)
);
create table private.retail_index_attributes (
  publication_id uuid not null references private.retail_index_publications on delete cascade,
  product_id uuid not null,
  facet_key text not null,
  display_value text not null,
  label_ru text,
  label_ro text
);
-- Long UTF-8 property values cannot safely be btree keys.
create index retail_index_filter on private.retail_index_attributes (publication_id, facet_key, product_id);
create index retail_index_product on private.retail_index_attributes (publication_id, product_id);
create table private.retail_base_facets (
  publication_id uuid not null references private.retail_index_publications on delete cascade,
  category_slug text,
  facet_key text not null,
  display_value text not null,
  label_ru text,
  label_ro text,
  product_count bigint not null
);
create index retail_base_scope on private.retail_base_facets (publication_id, category_slug);

alter table private.retail_index_publications enable row level security;
alter table private.retail_index_products enable row level security;
alter table private.retail_index_attributes enable row level security;
alter table private.retail_base_facets enable row level security;
revoke all on private.retail_index_publications, private.retail_index_products,
  private.retail_index_attributes, private.retail_base_facets from public, anon, authenticated, service_role;

create function private.build_retail_index(pub uuid) returns void
language plpgsql set search_path = '' as $$
begin
  insert into private.retail_index_publications values (pub) on conflict do nothing;
  if not found then return; end if;
  insert into private.retail_index_products
  select pub, p.public_id,
    array(select distinct node->>'slug' from jsonb_array_elements(p.category_path) node
          where node->>'slug' is not null), p.availability
  from public.public_retail_products p where p.publication_id = pub;

  -- One occurrence per product and value, including multi-valued properties.
  -- Apply the RO fallback before MIN, just like the live RPC.
  insert into private.retail_index_attributes
  select pub, p.public_id, spec->>'key', spec->>'value',
    min(spec->>'labelRu'), min(coalesce(spec->>'labelRo', spec->>'labelRu'))
  from public.public_retail_products p
  cross join lateral jsonb_array_elements(p.specifications) spec
  where p.publication_id = pub and spec->>'key' ~ '^property_[0-9a-f-]{36}$'
    and spec->>'value' is not null
  group by p.public_id, spec->>'key', spec->>'value';

  insert into private.retail_base_facets
  select pub, scope.slug, a.facet_key, a.display_value,
    min(a.label_ru), min(a.label_ro), count(*)
  from private.retail_index_attributes a
  join private.retail_index_products p using (publication_id, product_id)
  cross join lateral unnest(array_prepend(null::text, p.categories)) scope(slug)
  where a.publication_id = pub and btrim(a.display_value) <> ''
  group by scope.slug, a.facet_key, a.display_value;
end $$;

create function private.index_published_retail() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.build_retail_index(new.id);
  return new;
end $$;

revoke all on function private.build_retail_index(uuid), private.index_published_retail()
  from public, anon, authenticated, service_role;

create trigger index_published_retail after update of status on public.public_retail_publications
  for each row when (new.status = 'published' and old.status is distinct from new.status)
  execute function private.index_published_retail();

select private.build_retail_index(id) from public.public_retail_publications where status = 'published';
analyze private.retail_index_products;
analyze private.retail_index_attributes;
analyze private.retail_base_facets;

-- OR within a key, AND across keys. A facet ignores its own equality filter only.
create function private.retail_matches(pub uuid, filters jsonb)
returns table(product_id uuid, matched_keys text[])
language sql stable set search_path = '' as $$
  select a.product_id, array_agg(distinct a.facet_key)
  from private.retail_index_attributes a
  join jsonb_each(filters) selected on selected.key = a.facet_key
    and selected.value ? a.display_value
  where a.publication_id = pub
  group by a.product_id
$$;

create function private.retail_counts(pub uuid, category text, availability_filter text, filters jsonb, locale text)
returns table(facet_key text, label text, display_value text, product_count bigint)
language plpgsql stable set search_path = '' as $$
declare n integer;
begin
  if filters = '{}'::jsonb and availability_filter is null then
    return query select f.facet_key, case when locale='ro' then f.label_ro else f.label_ru end,
      f.display_value, f.product_count
    from private.retail_base_facets f where f.publication_id = pub and f.category_slug is not distinct from category;
    return;
  end if;
  select count(*) into n from jsonb_object_keys(filters);
  return query
    select a.facet_key, min(case when locale='ro' then a.label_ro else a.label_ru end),
      a.display_value, count(*)
    from private.retail_index_attributes a
    join private.retail_index_products p using (publication_id, product_id)
    left join private.retail_matches(pub, filters) m on m.product_id = a.product_id
    where a.publication_id = pub and btrim(a.display_value) <> ''
      and (availability_filter is null or p.availability = availability_filter)
      and (category is null or category = any(p.categories))
      and (n = 0 or cardinality(m.matched_keys) = n or
        (filters ? a.facet_key and coalesce(cardinality(m.matched_keys),0) = n - 1
          and not coalesce(a.facet_key = any(m.matched_keys),false)))
    group by a.facet_key, a.display_value;
end $$;

revoke all on function private.retail_matches(uuid,jsonb),
  private.retail_counts(uuid,text,text,jsonb,text) from public, anon, authenticated, service_role;

-- Patch only the two measured operators in the Search 2.0 definitions. Keep validation,
-- ranking, selection of out-of-range values, localized labels, grants and JSON contracts.
-- Stop on unreviewed drift, including drift in a delegated function.
do $migration$
declare
  facets regprocedure := 'public.list_public_retail_facets_v2(text,text,text,jsonb,text,integer)';
  products regprocedure := 'public.list_public_retail_products_snapshot_v2(text,text,text,text,jsonb,text,integer,integer)';
  src text;
  index_lookup constant text := $sql$
  if search_plan is null and p_facets is not null then
    select i.publication_id into indexed_pub
    from private.retail_index_publications i
    join public.public_retail_publications r on r.id = i.publication_id and r.status = 'published';
  end if;
$sql$;
begin
  if (select md5(replace(prosrc,chr(13),'')) from pg_proc where oid = facets)
     is distinct from '58c853f2439e1647beeac96c37d677af'
     or (select md5(replace(prosrc,chr(13),'')) from pg_proc where oid = products)
     is distinct from '10c0880b77a703a335e874dba9a50bf2' then
    raise exception 'Unexpected public retail Search 2.0 definitions';
  end if;
  src := replace(pg_get_functiondef(facets),chr(13),'');
  src := replace(src, 'declare result jsonb;', 'declare indexed_pub uuid; result jsonb;');
  src := replace(src, '  with scoped_products as (', index_lookup || '  with scoped_products as (');
  src := replace(src, '  ), counted as (', $sql$  ), counted as (
    select * from private.retail_counts(indexed_pub, p_category_slug, p_availability, p_facets, p_locale)
    where indexed_pub is not null
    union all$sql$);
  src := replace(src, 'where candidate.value', 'where indexed_pub is null and candidate.value');
  if position('private.retail_counts(' in src) = 0 or position('indexed_pub is null and candidate.value' in src) = 0 then
    raise exception 'Retail facet extension failed';
  end if;
  execute src;

  src := replace(pg_get_functiondef(products),chr(13),'');
  src := replace(src, 'declare result jsonb;', 'declare indexed_pub uuid; matching_ids uuid[]; result jsonb;');
  src := replace(src, '  with current_products as (', $sql$
  if (p_category_slug is not null or p_facets <> '{}'::jsonb)
     and not exists (select 1 from jsonb_object_keys(p_facets) k where k !~ '^property_[0-9a-f-]{36}$') then
$sql$ || index_lookup || $sql$
    if indexed_pub is not null then
      select array(
        select p.product_id from private.retail_index_products p
        where p.publication_id = indexed_pub
          and (p_category_slug is null or p_category_slug = any(p.categories))
          and (p_facets = '{}'::jsonb or p.product_id in (
            select m.product_id from private.retail_matches(indexed_pub, p_facets) m
            where cardinality(m.matched_keys) = (select count(*) from jsonb_object_keys(p_facets))
          ))
      ) into matching_ids;
      p_category_slug := null;
      p_facets := '{}'::jsonb;
    end if;
  end if;
  with current_products as ($sql$);
  src := replace(src, 'where (p_category_slug is null or exists (',
    'where (matching_ids is null or product.public_id = any(matching_ids))
      and (p_category_slug is null or exists (');
  if position('product.public_id = any(matching_ids)' in src) = 0 or position('into matching_ids' in src) = 0 then
    raise exception 'Retail product extension failed';
  end if;
  execute src;
end
$migration$;
