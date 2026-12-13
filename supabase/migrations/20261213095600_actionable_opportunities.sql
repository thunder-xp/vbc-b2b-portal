begin;

-- Extend only the authenticated read path. Preserve the existing filtering,
-- ranking, price selection and grants, without copying or changing the workers.
do $migration$
declare
  original text := replace(pg_get_functiondef(
    'public.list_partner_commercial_opportunities(uuid,text,integer,integer)'::regprocedure
  ), E'\r\n', E'\n');
  definition text;
  cart_join text := $join$  left join public.carts current_cart
    on current_cart.company_id = target_company_id
   and current_cart.created_by = actor
   and current_cart.status in ('active', 'submitting')
  left join public.cart_items current_cart_item
    on current_cart_item.cart_id = current_cart.id
   and current_cart_item.product_id = product.id
   and current_cart_item.quantity > 0$join$;
begin
  if position('can_stock boolean;' in original) = 0
    or position('with filtered as (' in original) = 0
    or position('and opportunity.expires_at > now()' in original) = 0
    or position('''lastConfirmedAt'', page.last_confirmed_at,' in original) = 0
    or position(cart_join in original) = 0 then
    raise exception 'Unexpected opportunity read model. Review the current RPC before extending it.';
  end if;
  definition := replace(original, 'can_stock boolean;', $declare$can_stock boolean;
  disabled_types text[];
  permissions text[];
  can_history boolean;
  can_catalog boolean;
  can_repeat boolean;
  allow_offers boolean;$declare$);
  definition := replace(definition, 'with filtered as (', $setup$
  select coalesce((
    select p.disabled_opportunities
    from public.partner_notification_preferences p
    where p.company_id = target_company_id and p.user_id = actor and p.event_group = 'commercial'
  ), '{}'::text[]) into disabled_types;
  can_history := public.has_permission(target_company_id, 'orders.view');
  can_catalog := public.has_permission(target_company_id, 'catalog.view');
  can_repeat := can_history and public.has_permission(target_company_id, 'orders.manage')
    and public.has_permission(target_company_id, 'cart.manage');
  allow_offers := public.has_permission(target_company_id, 'campaigns.view')
    and not ('relevant_merchandising_offer' = any(disabled_types));
  with filtered as ($setup$);
  -- has_permission is a single-code lookup of this same effective permission
  -- array. Resolve it once, including for the original list checks.
  definition := replace(definition, 'if actor is null', $permissions$
  select coalesce((
    select ctx.effective_permission_codes
    from public.get_effective_company_permissions(target_company_id) ctx
    where ctx.user_id = actor and ctx.membership_status = 'active' and not ctx.is_internal_override
  ), '{}'::text[]) into permissions;
  if actor is null$permissions$);
  definition := regexp_replace(definition,
    $pattern$public\.has_permission\(\s*target_company_id,\s*('[a-z_.]+')\s*\)$pattern$,
    $test$coalesce(\1 = any(permissions), false)$test$, 'g');
  if position('into permissions;' in definition) = 0 or position('public.has_permission(' in definition) <> 0
    or position('''opportunities.view'' = any(permissions)' in definition) = 0 then
    raise exception 'Unexpected opportunity permission check';
  end if;
  definition := replace(definition, 'and opportunity.expires_at > now()', $where$and opportunity.expires_at > now()
      and not (opportunity.opportunity_type = any(disabled_types))
      and (opportunity.product_id is null or can_catalog)
      and (opportunity.opportunity_type not in ('repeat_purchase_available','related_product','relevant_product_low_stock') or can_history)
      and (opportunity.opportunity_type <> 'previous_order_repeatable' or (can_repeat and exists (
        select 1 from public.partner_order_history history
        where history.id = opportunity.source_entity_id and history.company_id = target_company_id
          and history.partner_visible and history.one_c_posted and not history.one_c_deletion_mark
      )))
      and (opportunity.opportunity_type <> 'relevant_merchandising_offer' or allow_offers)
      and (opportunity.opportunity_type <> 'relevant_product_price_decreased' or (can_retail and not can_partner))
      and (opportunity.opportunity_type not in (
        'watched_product_back_in_stock','relevant_product_arrival_confirmed','relevant_product_low_stock',
        'source_product_low_stock_with_available_analog','repeat_purchase_available'
      ) or can_stock)
      and (opportunity.opportunity_type <> 'related_product' or exists (
        select 1 from public.product_relations r
        where r.source_product_id = opportunity.source_entity_id
          and r.target_product_id = opportunity.product_id and r.relation_type = 'related' and r.is_active
      ))
      and (opportunity.opportunity_type <> 'source_product_low_stock_with_available_analog' or exists (
        select 1 from public.product_relations r
        join public.catalog_products alt on alt.id = r.target_product_id and alt.is_active and alt.is_visible
        join public.product_stock_totals s on s.product_id = alt.id and s.is_published
          and s.freshness_state = 'authoritative' and s.synced_at >= now() - interval '24 hours' and s.available_quantity > 0
        where r.source_product_id = opportunity.product_id and r.relation_type = 'analog' and r.is_active
      ))$where$);
  definition := replace(definition, '''lastConfirmedAt'', page.last_confirmed_at,', $fields$'lastConfirmedAt', page.last_confirmed_at,
          'expiresAt', page.expires_at,
          'allowOffers', allow_offers,$fields$);
  definition := replace(definition, '''reasonMetadata'', page.safe_reason_metadata,', $fields$'reasonMetadata', case
            when can_history then page.safe_reason_metadata
            else page.safe_reason_metadata - 'purchaseCount'
          end,$fields$);
  definition := replace(definition, '''secondaryReasons'', page.secondary_reason_codes,', $fields$'secondaryReasons', case
            when can_history then page.secondary_reason_codes
            else array_remove(page.secondary_reason_codes, 'repeat_purchase')
          end,$fields$);
  definition := replace(definition, 'when not can_stock then null', $stock$when not can_stock
                or stock.freshness_state is distinct from 'authoritative'
                or stock.synced_at is null or stock.synced_at < now() - interval '24 hours' then null$stock$);
  -- Multiple project carts must not multiply a product card or its impressions.
  definition := replace(definition, cart_join, $join$  left join lateral (
    select item.id
    from public.carts cart
    join public.cart_items item on item.cart_id = cart.id
    where cart.company_id = target_company_id and cart.created_by = actor
      and cart.status in ('active', 'submitting')
      and item.product_id = product.id and item.quantity > 0
    limit 1
  ) current_cart_item on true$join$);
  execute definition;
end;
$migration$;

-- Aggregate only existing behavior events. No identity data or inferred orders.
create or replace function public.get_partner_opportunity_engagement()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not coalesce(public.has_internal_permission('admin.opportunities.view'), false) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  return (
    select jsonb_build_object(
      'displayed', count(*) filter (where event_name = 'opportunity_viewed'),
      'opened', count(*) filter (where event_name in ('opportunity_product_opened','opportunity_template_opened','opportunity_repeat_started','dashboard_offer_opened')),
      'products', count(*) filter (where event_name = 'opportunity_product_opened'),
      'dismissed', count(*) filter (where event_name = 'opportunity_dismissed'),
      'cartAdds', count(*) filter (where event_name = 'opportunity_added_to_cart'),
      'repeats', count(*) filter (where event_name = 'opportunity_repeat_started'),
      'estimates', count(*) filter (where event_name = 'dashboard_continue_work_clicked')
    )
    from public.partner_behavior_events
    where occurred_at >= now() - interval '30 days'
      and ((source_surface = 'opportunity_card' and event_name in (
        'opportunity_viewed','opportunity_product_opened','opportunity_template_opened',
        'opportunity_repeat_started','dashboard_offer_opened','opportunity_dismissed','opportunity_added_to_cart'
      )) or (source_surface = 'dashboard_estimate' and event_name = 'dashboard_continue_work_clicked'))
  );
end;
$$;
revoke all on function public.get_partner_opportunity_engagement() from public, anon, authenticated;
grant execute on function public.get_partner_opportunity_engagement() to authenticated;

commit;
