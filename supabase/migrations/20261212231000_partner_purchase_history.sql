-- Read the existing 1C history projections only. Search 2.0 parses the query
-- once per request. A historic spelling can still match a retired product.
begin;

create or replace function private.purchase_product_matches(plan jsonb, sku text, product_name text)
returns boolean language sql immutable parallel safe set search_path = '' as $$
  select strpos(private.catalog_search_text(sku), plan->>'raw') > 0
      or strpos(private.catalog_search_text(product_name), plan->>'raw') > 0
      or private.catalog_search_rank(plan, coalesce(sku,''), coalesce(product_name,''),
        null, null, null, null, '[]'::jsonb) is not null
$$;
revoke all on function private.purchase_product_matches(jsonb,text,text)
  from public, anon, authenticated, service_role;

create or replace function public.get_partner_order_history_page_v2(
  p_company_id uuid, p_filter text default 'all', p_search text default null,
  p_from date default null, p_to date default null,
  p_offset integer default 0, p_limit integer default 25
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  permissions text[];
  can_manage boolean;
  can_view_catalog boolean;
  can_view_price boolean;
  search_plan jsonb;
  date_start timestamptz := p_from::timestamp at time zone 'Europe/Chisinau';
  date_end timestamptz := (p_to + 1)::timestamp at time zone 'Europe/Chisinau';
  result jsonb;
begin
  select ctx.effective_permission_codes into permissions
    from public.get_effective_company_permissions(p_company_id) ctx
    where ctx.user_id = auth.uid() and ctx.membership_status = 'active' and not ctx.is_internal_override;
  if not coalesce('orders.view' = any(permissions), false) then
    raise exception 'Order history access denied.' using errcode = '42501';
  end if;
  if p_filter is null or p_filter not in ('all','processing','open','preorder','test','completed')
    or p_limit is null or p_limit not between 1 and 25 or p_offset is null or p_offset < 0
    or length(p_search) > 100 or p_from > p_to then
    raise exception 'Invalid history filters.' using errcode = '22023';
  end if;
  can_manage := 'orders.manage' = any(permissions);
  can_view_catalog := 'catalog.view' = any(permissions);
  can_view_price := 'pricing.partner_price.view' = any(permissions);
  search_plan := private.catalog_search_plan(p_search, '{}');

  -- Only ids and sort keys participate in the count. No full-order payloads
  -- or merge identities leave the database. Hidden ERP rows still supersede
  -- their portal receipt, even when outside the selected period or filter.
  with eligible as materialized (
    select h.id, h.one_c_document_date as ordered_at,
      (h.one_c_posted and strpos(lower(h.external_1c_order_number),lower(btrim(p_search))) > 0) as number_match
    from public.partner_order_history h
    where h.company_id = p_company_id and h.partner_visible and not h.one_c_deletion_mark
      and (p_filter = 'all' or (p_filter = 'processing' and not h.one_c_posted)
           or (h.one_c_posted and h.one_c_state_code = p_filter))
      and (date_start is null or h.one_c_document_date >= date_start)
      and (date_end is null or h.one_c_document_date < date_end)
  ), spellings as materialized (
    -- Search once per distinct historical spelling in the authorized scope.
    -- The no-search path skips line and catalog reads entirely.
    select i.product_id, i.external_product_ref, i.sku, i.product_name, array_agg(h.id) as order_ids
    from eligible h join public.partner_order_history_items i on i.order_history_id = h.id
    where search_plan is not null and not h.number_match
    group by i.product_id, i.external_product_ref, i.sku, i.product_name
  ), candidates as materialized (
    select h.id, h.ordered_at, false as receipt
    from eligible h
    where search_plan is null or h.number_match or h.id in (
      select unnest(i.order_ids) from spellings i
      left join public.catalog_products p on can_view_catalog and p.id = i.product_id
        and p.is_active and p.is_visible and lower(p.external_1c_id) = lower(i.external_product_ref)
      where private.purchase_product_matches(search_plan, i.sku, i.product_name)
        or (p.id is not null and private.purchase_product_matches(search_plan, p.sku, p.name))
    )
    union all
    select o.id, coalesce(o.external_1c_date,o.confirmed_at,o.submitted_at,o.updated_at), true
    from public.partner_orders o
    where can_manage and p_filter in ('all','processing') and o.company_id = p_company_id
      and o.status = 'submitted' and o.integration_status = 'confirmed'
      and o.authoritative_presence <> 'confirmed_missing_from_1c'
      and (date_start is null or coalesce(o.external_1c_date,o.confirmed_at,o.submitted_at,o.updated_at) >= date_start)
      and (date_end is null or coalesce(o.external_1c_date,o.confirmed_at,o.submitted_at,o.updated_at) < date_end)
      and not exists (
        select 1 from public.partner_order_history shadow
        where shadow.company_id = p_company_id
          and (shadow.portal_order_id = o.id or shadow.external_1c_order_ref = lower(o.external_1c_ref))
      )
      and (search_plan is null or strpos(lower(o.external_1c_number),lower(btrim(p_search))) > 0
        or exists (
          select 1 from public.partner_order_items line
          where line.order_id = o.id
            and private.purchase_product_matches(search_plan,line.sku,line.product_name)
        ))
  ), page as materialized (
    select * from candidates order by receipt desc, ordered_at desc, id limit p_limit offset p_offset
  ), documents as (
    select link.order_history_id, count(*) as document_count
    from page
    join public.partner_document_orders link on not page.receipt and link.order_history_id = page.id
    join public.partner_documents d on d.id = link.document_id
    where d.is_current and d.archived_at is null and d.status <> 'archived'
      and (d.company_id is null or d.company_id = p_company_id)
      and public.partner_document_permission(d.document_type) = any(permissions)
    group by link.order_history_id
  ), receipt_counts as (
    select i.order_id, count(*) as positions, sum(i.quantity) as units
    from page join public.partner_order_items i on page.receipt and i.order_id = page.id
    group by i.order_id
  )
  select jsonb_build_object('total', (select count(*) from candidates),
    'items', coalesce(jsonb_agg(jsonb_build_object(
      'id', page.id, 'portal_fallback', page.receipt,
      'external_1c_order_number', case when page.receipt then o.external_1c_number
        when h.one_c_posted then h.external_1c_order_number end,
      'one_c_posted', coalesce(h.one_c_posted,false),
      'one_c_state_code', case when h.one_c_posted then h.one_c_state_code end,
      'one_c_document_date', page.ordered_at,
      'one_c_delivery_date', case when page.receipt then o.requested_delivery_date else h.one_c_delivery_date end,
      'one_c_last_synced_at', coalesce(h.one_c_last_synced_at,o.confirmed_at,o.submitted_at,o.updated_at),
      'position_count', coalesce(h.position_count,counts.positions,0),
      'total_unit_count', coalesce(h.total_unit_count,counts.units,0),
      'document_total', case when can_view_price then case when page.receipt then o.document_total else h.document_total end end,
      'currency_code', case when can_view_price then case when page.receipt then o.currency_code else h.currency_code end end,
      'document_count', coalesce(docs.document_count,0),
      'project_name', cart.project_name
    ) order by page.receipt desc, page.ordered_at desc, page.id), '[]'))
  into result
  from page
  left join public.partner_order_history h on not page.receipt and h.id = page.id
  left join public.partner_orders o on can_manage and o.company_id = p_company_id
    and o.id = case when page.receipt then page.id else h.portal_order_id end
  left join public.carts cart on cart.id = o.cart_id and cart.company_id = p_company_id
    and cart.created_by = auth.uid() and cart.status = 'converted'
  left join documents docs on docs.order_history_id = page.id
  left join receipt_counts counts on counts.order_id = page.id;
  return result;
end;
$$;
revoke all on function public.get_partner_order_history_page_v2(uuid,text,text,date,date,integer,integer)
  from public, anon, authenticated, service_role;
grant execute on function public.get_partner_order_history_page_v2(uuid,text,text,date,date,integer,integer)
  to authenticated;

-- The v5 quick-order surface remains active-catalog-only. This projection
-- also keeps unmatched history and selects a real line for repeat preview.
-- Prices, images and availability are resolved in the shared page batch.
create or replace function public.get_partner_previously_purchased_products_v6(
  p_company_id uuid, p_category_ids uuid[] default '{}', p_search text default null,
  p_period_days integer default 365, p_limit integer default 20, p_offset integer default 0,
  p_sort text default 'recent'
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  permissions text[];
  search_plan jsonb;
  local_today date := (statement_timestamp() at time zone 'Europe/Chisinau')::date;
  result jsonb;
begin
  select ctx.effective_permission_codes into permissions
    from public.get_effective_company_permissions(p_company_id) ctx
    where ctx.user_id = auth.uid() and ctx.membership_status = 'active' and not ctx.is_internal_override;
  if not coalesce(permissions @> array['orders.view','catalog.view'], false) then
    raise exception 'Previously purchased products access denied.' using errcode = '42501';
  end if;
  if p_period_days is null or p_period_days not in (30,60,90,365)
    or p_limit is null or p_limit not between 1 and 24
    or p_offset is null or p_offset not between 0 and 5000
    or p_sort is null or p_sort not in ('recent','frequent','name')
    or cardinality(p_category_ids) > 50 or length(p_search) > 100 then
    raise exception 'Invalid purchased product filters.' using errcode = '22023';
  end if;
  search_plan := private.catalog_search_plan(p_search,'{}');

  -- Use partner_order_history_company_date_idx and order_history_id, line_number.
  -- external_1c_order_ref is unique on this read model. Do not join documents
  -- or union portal receipts. Multiple lines of one SKU still count as one order.
  with recursive category_tree as (
    select id as root_id, id from public.catalog_categories where parent_id is null and is_active
    union all
    select tree.root_id, c.id from category_tree tree
      join public.catalog_categories c on c.parent_id = tree.id and c.is_active
  ), scoped_lines as materialized (
    select h.id as order_id, h.one_c_document_date as purchased_at,
      coalesce(nullif(nullif(lower(btrim(i.external_product_ref)),''),'00000000-0000-0000-0000-000000000000'),
               'line:' || i.id::text) as product_ref,
      i.id, i.line_number, i.quantity,
      case when search_plan is not null then i.sku end as sku,
      case when search_plan is not null then i.product_name end as product_name
    from public.partner_order_history h
    join public.partner_order_history_items i on i.order_history_id = h.id and i.quantity > 0
    where h.company_id = p_company_id and h.partner_visible and h.one_c_posted
      and not h.one_c_deletion_mark and h.one_c_state_code = 'completed' and h.origin_type <> 'internal_1c'
      and h.one_c_document_date >= (local_today - (p_period_days - 1))::timestamp at time zone 'Europe/Chisinau'
      and h.one_c_document_date < (local_today + 1)::timestamp at time zone 'Europe/Chisinau'
  ), spellings as materialized (
    select distinct product_ref, sku, product_name from scoped_lines where search_plan is not null
  ), order_products as (
    select order_id, purchased_at, product_ref,
      (array_agg(id order by line_number))[1] as line_id, sum(quantity) as units
    from scoped_lines
    group by order_id, purchased_at, product_ref
  ), evidence as (
    select distinct on (product_ref) product_ref, order_id, line_id,
      purchased_at as last_purchased_at, units as last_quantity,
      count(*) over product_window as purchase_count,
      sum(units) over product_window as total_quantity
    from order_products
    window product_window as (partition by product_ref)
    order by product_ref, purchased_at desc, order_id desc
  ), products as materialized (
    select e.order_id, e.line_id, e.last_purchased_at, e.last_quantity, e.purchase_count, e.total_quantity,
      p.id, coalesce(p.name,i.product_name) as name, coalesce(p.sku,i.sku) as sku, p.slug,
      category.id as category_id, category.name as category_name, category.slug as category_slug,
      tree.root_id, (search_plan is null or e.product_ref in (
        select s.product_ref from spellings s
        where private.purchase_product_matches(search_plan,s.sku,s.product_name)
      ) or (p.id is not null and private.purchase_product_matches(search_plan,p.sku,p.name))) as matches
    from evidence e
    join public.partner_order_history_items i on i.id = e.line_id
    left join public.catalog_products p on p.id = i.product_id and p.is_active and p.is_visible
      and lower(p.external_1c_id) = e.product_ref
    left join public.catalog_categories category on category.id = p.category_id and category.is_active
    left join category_tree tree on tree.id = category.id
  ), filtered as materialized (
    select * from products where matches and
      (coalesce(cardinality(p_category_ids),0) = 0 or root_id = any(p_category_ids))
  ), page as (
    select f.*, row_number() over (order by
      case when p_sort = 'frequent' then f.purchase_count end desc,
      case when p_sort = 'name' then lower(f.name) end,
      f.last_purchased_at desc, f.line_id) as ordinal
    from filtered f order by ordinal limit p_limit offset p_offset
  ), facets as (
    select c.id,c.external_1c_id,c.name,c.slug,count(*) as product_count
    from products p join public.catalog_categories c on c.id = p.root_id
    where c.external_1c_id is not null group by c.id
  )
  select jsonb_build_object(
    'items', coalesce((select jsonb_agg(to_jsonb(page) - 'matches' - 'root_id' - 'ordinal' order by ordinal) from page),'[]'),
    'allCount', (select count(*) from products),
    'totalCount', (select count(*) from filtered),
    'categories', coalesce((select jsonb_agg(jsonb_build_object(
      'id', id, 'external1cId', external_1c_id, 'name', name, 'slug', slug, 'productCount', product_count
    ) order by name,id) from facets),'[]')
  ) into result;
  return result;
end;
$$;
revoke all on function public.get_partner_previously_purchased_products_v6(uuid,uuid[],text,integer,integer,integer,text)
  from public, anon, authenticated, service_role;
grant execute on function public.get_partner_previously_purchased_products_v6(uuid,uuid[],text,integer,integer,integer,text)
  to authenticated;

commit;
