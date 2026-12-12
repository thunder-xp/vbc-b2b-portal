-- One local page of current product identities. Only a visible order line can
-- supply a discontinued source for analogs. Hidden source metadata stays private.
create or replace function public.get_partner_purchase_catalog_v1(
  p_company_id uuid, p_product_ids uuid[], p_line_ids uuid[]
) returns jsonb
language plpgsql stable security definer
set search_path = ''
set row_security = off
as $$
declare
  permissions text[];
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if cardinality(p_product_ids) > 100 or cardinality(p_line_ids) > 100 then
    raise exception 'Invalid purchase catalog bounds' using errcode = '22023';
  end if;
  select ctx.effective_permission_codes into permissions
  from public.get_effective_company_permissions(p_company_id) ctx
  where ctx.user_id = auth.uid() and ctx.membership_status = 'active'
    and not ctx.is_internal_override;
  if not coalesce('orders.view' = any(permissions) and 'catalog.view' = any(permissions), false)
  then return '[]'::jsonb; end if;
  return (
    with sources as materialized (
      select item.id line_id, original.id product_id, item.external_product_ref
      from public.partner_order_history_items item
      join public.partner_order_history h on h.id = item.order_history_id
      left join public.catalog_products original on original.id = item.product_id
        and lower(original.external_1c_id) = lower(item.external_product_ref)
      where item.id = any(p_line_ids) and h.company_id = p_company_id
        and h.partner_visible and not h.one_c_deletion_mark
      union all
      select null::uuid, id, null::text
      from unnest(p_product_ids) requested(id)
      where coalesce(cardinality(p_line_ids), 0) = 0
    ), identities as materialized (
      select distinct product_id from sources where product_id is not null
    ), favorites as (
      select i.product_id
      from identities i
      join public.purchasing_list_items entry on entry.product_id = i.product_id
      join public.purchasing_lists list on list.id = entry.list_id
      where 'purchasing_lists.view' = any(permissions) and list.company_id = p_company_id
        and list.created_by = auth.uid() and list.is_system_favorites and list.archived_at is null
    ), analogs as (
      select link.source_product_id, target.id, target.name, target.slug, target.sku,
        row_number() over (partition by link.source_product_id
          order by link.sort_order, target.sort_order, lower(target.name), target.id) as rank
      from identities
      join public.product_relations link on link.source_product_id = identities.product_id
        and link.is_active and link.relation_type = 'analog'
      join public.catalog_products target on target.id = link.target_product_id
        and target.is_active and target.is_visible
      where link.target_product_id <> link.source_product_id
    ), alternatives as (
      select source_product_id, jsonb_agg(jsonb_build_object(
        'id', id, 'name', name, 'slug', slug, 'sku', sku
      ) order by rank) cards
      from analogs where rank <= 5 group by source_product_id
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'line_id', s.line_id, 'product_id', p.id, 'name', p.name, 'slug', p.slug, 'sku', p.sku,
      'image_url', coalesce(p.image_source_url, p.image_url, (
        select i.url from public.catalog_product_images i where i.product_id = p.id
        order by i.is_primary desc, i.sort_order, i.id limit 1
      )),
      'valid_identity', coalesce(p.external_1c_id ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
        and p.external_1c_id <> '00000000-0000-0000-0000-000000000000'
        and (s.line_id is null or lower(s.external_product_ref) = lower(p.external_1c_id)), false),
      'can_repeat', 'cart.manage' = any(permissions) and 'orders.manage' = any(permissions),
      'can_view_partner_price', 'pricing.partner_price.view' = any(permissions),
      'can_view_retail_price', 'pricing.retail_price.view' = any(permissions),
      'can_view_stock', 'stock.view' = any(permissions),
      'can_watch', 'purchasing_lists.view' = any(permissions) and 'purchasing_lists.manage' = any(permissions),
      'watching', favorites.product_id is not null,
      'analogs', coalesce(alternatives.cards, '[]'::jsonb)
    )), '[]'::jsonb)
    from sources s
    left join public.catalog_products p on p.id = s.product_id and p.is_active and p.is_visible
    left join favorites on favorites.product_id = p.id
    left join alternatives on alternatives.source_product_id = s.product_id
    where s.line_id is not null or p.id is not null
  );
end;
$$;
revoke all on function public.get_partner_purchase_catalog_v1(uuid, uuid[], uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.get_partner_purchase_catalog_v1(uuid, uuid[], uuid[]) to authenticated;

-- Preserve the bounded document / event aggregate. VAT is submission evidence
-- only. No conversion, tax arithmetic or reconstruction from today's catalog.
create or replace function public.get_partner_order_detail_v3(p_order_id uuid)
returns jsonb language plpgsql stable security invoker
set search_path = ''
as $$
declare
  detail jsonb := public.get_partner_order_detail_v2(p_order_id, 100, 20);
  amounts jsonb;
begin
  if detail is null then return null; end if;
  if detail->>'can_view_partner_price' is distinct from 'true' then
    return detail #- '{order,document_total}' #- '{portal_snapshot,document_total}';
  end if;
  if detail#>>'{order,portal_order_id}' is null then return detail; end if;
  with matches as (
    select item.id, snapshot.value,
      count(*) over (partition by item.id) line_count,
      count(*) over (partition by snapshot.ordinality) snapshot_count
    from public.partner_orders submission
    cross join lateral jsonb_array_elements(case when jsonb_typeof(submission.payload_snapshot->'items') = 'array'
      then submission.payload_snapshot->'items' else '[]'::jsonb end) with ordinality snapshot
    join public.partner_order_history_items item
      on item.order_history_id = (detail#>>'{order,id}')::uuid
      and lower(item.external_product_ref) = lower(snapshot.value#>>'{productReference,externalId}')
      and item.sku = snapshot.value->>'sku'
      and to_jsonb(item.quantity) = snapshot.value->'quantity'
      and item.currency_code = snapshot.value#>>'{price,currency}'
      and to_jsonb(item.unit_price) = snapshot.value#>'{price,amount}'
      and to_jsonb(item.line_total) = snapshot.value->'lineTotal'
    where submission.id = (detail#>>'{order,portal_order_id}')::uuid
      and submission.company_id = (detail#>>'{order,company_id}')::uuid
      and submission.payload_snapshot->'vatIncluded' = 'true'::jsonb
  )
  select jsonb_object_agg(id, jsonb_build_object(
    'amount', value->'vatAmount', 'rate', value->'vatRatePercent'
  )) into amounts from matches
  where line_count = 1 and snapshot_count = 1
    and jsonb_typeof(value->'vatAmount') = 'number'
    and jsonb_typeof(value->'vatRatePercent') = 'number';
  return detail || jsonb_build_object('submission_vat', amounts);
end;
$$;
revoke all on function public.get_partner_order_detail_v3(uuid) from public, anon, authenticated, service_role;
grant execute on function public.get_partner_order_detail_v3(uuid) to authenticated;
