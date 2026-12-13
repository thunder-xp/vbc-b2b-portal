-- Keep the existing quantity delta, provenance and unmet-demand writers. Only the
-- checked entry point below may submit a subset to the internal writer.
begin;

revoke all on function public.merge_estimate_products_into_cart(uuid,uuid,uuid,jsonb,uuid,jsonb),
  public.transfer_estimate_to_cart_v2(uuid,uuid,jsonb)
  from public, anon, authenticated, service_role;

-- Fail closed if either deployed implementation differs from the governed source.
-- Do not duplicate the commercial validation or the demand rollup in this migration.
do $patch$
declare
  writer text := pg_get_functiondef('public.transfer_estimate_to_cart_v2(uuid,uuid,jsonb)'::regprocedure);
  importer text := pg_get_functiondef('public.create_estimate_from_cart(uuid,text,text,jsonb,uuid)'::regprocedure);
begin
  if strpos(writer, 'if input_count <> expected_count or distinct_line_count <> input_count') = 0
    or strpos(importer, 'target_cart.status <> ''active''') = 0
    or strpos(importer, 'prior.created_by <> auth.uid() or prior.direction') = 0 then
    raise exception 'Unexpected estimate cart implementation';
  end if;
  execute replace(writer, 'if input_count <> expected_count or distinct_line_count <> input_count',
    'if input_count not between 1 and expected_count or distinct_line_count <> input_count');
  -- Reading a parked project does not switch the user's active cart.
  importer := replace(importer, 'target_cart.status <> ''active''',
    'target_cart.status not in (''active'', ''parked'') or auth.uid() is null
    or public.can_manage_partner_order_company(target_cart.company_id) is not true');
  execute replace(importer, 'prior.created_by <> auth.uid() or prior.direction',
    'prior.created_by <> auth.uid() or prior.cart_id is distinct from target_cart.id or prior.direction');
end;
$patch$;
alter function public.transfer_estimate_to_cart_v2(uuid,uuid,jsonb) set search_path = '';
alter function public.create_estimate_from_cart(uuid,text,text,jsonb,uuid) set search_path = '';

create function public.transfer_estimate_to_project_cart(
  target_estimate_id uuid, target_version_id uuid, expected_estimate_revision integer,
  target_request_key uuid, target_cart_id uuid, new_cart_name text, target_items jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  source public.estimates;
  accepted public.estimate_versions;
  destination public.carts;
  prior public.estimate_cart_conversions;
  fingerprint text;
  base_prices jsonb;
  can_view_stock boolean;
  checked_items jsonb;
  invalid_quantity boolean;
  added_products integer;
  receipt jsonb;
begin
  if actor is null or target_estimate_id is null or target_request_key is null
    or expected_estimate_revision is null or expected_estimate_revision < 1
    or jsonb_typeof(target_items) is distinct from 'array'
    or jsonb_array_length(target_items) not between 1 and 500
    or (target_cart_id is not null and new_cart_name is not null) then
    raise exception 'Invalid transfer selection' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(actor::text || ':' || target_request_key::text, 0));
  select * into source from public.estimates where id = target_estimate_id for update;
  if source.id is null or source.deleted_at is not null
    or public.can_access_estimates(source.company_id, 'estimates.convert_to_cart') is not true
    or public.can_manage_partner_order_company(source.company_id) is not true then
    raise exception 'Estimate unavailable' using errcode = '42501';
  end if;

  select encode(extensions.digest(jsonb_build_array(
    expected_estimate_revision, target_cart_id, new_cart_name, jsonb_agg(i.line_id order by i.line_id)
  )::text, 'sha256'), 'hex') into fingerprint
  from jsonb_to_recordset(target_items) i(line_id uuid);
  select * into prior from public.estimate_cart_conversions
    where company_id = source.company_id and request_key = target_request_key;
  if prior.id is not null then
    if prior.created_by <> actor or prior.direction <> 'estimate_to_cart'
      or prior.estimate_id <> source.id or prior.version_id is distinct from target_version_id
      or prior.summary->>'selectionHash' is distinct from fingerprint then
      raise exception 'Request key is already used' using errcode = '23505';
    end if;
    return prior.summary - 'selectionHash' || jsonb_build_object('cartId', prior.cart_id, 'repeated', true);
  end if;
  if source.revision <> expected_estimate_revision or
    (source.lifecycle_status = 'accepted' and source.accepted_version_id is distinct from target_version_id) then
    raise exception 'Estimate changed' using errcode = 'PT409';
  end if;
  if target_version_id is not null then
    select * into accepted from public.estimate_versions
      where id = target_version_id and estimate_id = source.id and company_id = source.company_id for update;
    if accepted.id is null or source.lifecycle_status <> 'accepted'
      or source.accepted_version_id is distinct from accepted.id or accepted.status <> 'accepted' then
      raise exception 'Accepted version changed' using errcode = 'PT409';
    end if;
  end if;

  -- Multi-Cart selection, optional creation and mutation share the same lease.
  -- A null destination is valid only for a first/unnamed main cart.
  if new_cart_name is not null then
    perform public.manage_partner_project_cart(source.company_id, 'create', null, new_cart_name);
  elsif target_cart_id is not null then
    perform public.manage_partner_project_cart(source.company_id, 'select', target_cart_id);
  end if;
  destination := private.lock_partner_cart_context(source.company_id, target_cart_id, new_cart_name is null);

  select private.partner_base_price_context_v1(source.company_id, array(
    select distinct line.product_id from public.estimate_items line
    join jsonb_to_recordset(target_items) i(line_id uuid) on i.line_id = line.id
    where line.estimate_id = source.id and line.line_type = 'product'
  ), company.external_1c_price_type_id) into base_prices
  from public.partner_companies company where company.id = source.company_id;
  can_view_stock := public.has_permission(source.company_id, 'stock.view');

  -- Rebuild commercial evidence from the local read models, never from a
  -- selling price, saved snapshot, or caller-supplied stock/price assertion.
  with snapshot_lines as materialized (
    select * from jsonb_to_recordset(accepted.snapshot->'items')
      v(id uuid, product_id uuid, line_type text, quantity numeric)
  ), selected as (
    select line.id line_id, line.product_id, line.quantity::integer requested_quantity,
      (base_prices -> line.product_id::text ->> 'price_amount')::numeric current_price,
      upper(base_prices -> line.product_id::text ->> 'currency') currency_code,
      stock.available_quantity stock_quantity,
      sum(line.quantity) over (partition by line.product_id order by line.position, line.id
        rows between unbounded preceding and 1 preceding) prior_quantity
    from jsonb_to_recordset(target_items) i(line_id uuid, product_id uuid, requested_quantity numeric,
      current_price numeric, currency_code text)
    join public.estimate_items line on line.id = i.line_id and line.estimate_id = source.id
      and line.line_type = 'product' and line.product_id = i.product_id
      and line.quantity = i.requested_quantity and line.quantity between 1 and 9999
      and line.quantity = trunc(line.quantity)
    join public.catalog_products product on product.id = line.product_id and product.is_active and product.is_visible
    left join public.product_stock_totals stock on stock.product_id = line.product_id and can_view_stock
      and stock.is_published and stock.freshness_state = 'authoritative'
    left join snapshot_lines v on v.id = line.id and v.line_type = 'product'
      and v.product_id = line.product_id and v.quantity = line.quantity
    where (base_prices -> line.product_id::text ->> 'price_amount')::numeric = i.current_price
      and upper(base_prices -> line.product_id::text ->> 'currency') = i.currency_code
      and (target_version_id is null or v.id is not null)
  ), allocated as (
    select line_id, product_id, requested_quantity, current_price, currency_code,
      case when stock_quantity is not null then greatest(stock_quantity - coalesce(prior_quantity,0),0) end available_quantity
    from selected
  )
  select jsonb_agg(to_jsonb(a) || jsonb_build_object('stock_status', case
      when available_quantity is null then 'STOCK_UNKNOWN'
      when available_quantity >= requested_quantity then 'FULLY_AVAILABLE'
      when available_quantity > 0 then 'PARTIAL_STOCK'
      else 'OUT_OF_STOCK' end))
    into checked_items from allocated a;
  if jsonb_array_length(checked_items) is distinct from jsonb_array_length(target_items) then
    raise exception 'Estimate selection or pricing changed' using errcode = 'PT409';
  end if;

  -- Reject impossible aggregate quantities before the legacy writer can cap them.
  with requested as (
    select i.product_id, sum(i.requested_quantity - coalesce(s.governed_quantity, 0)) delta
    from jsonb_to_recordset(checked_items) i(line_id uuid, product_id uuid, requested_quantity integer)
    left join public.cart_item_sources s on s.cart_id = destination.id and s.source_type = 'estimate'
      and s.source_estimate_id = source.id and s.source_estimate_line_id = i.line_id
    group by i.product_id
  )
  select bool_or(coalesce(item.quantity, 0) + r.delta not between 1 and 9999),
    count(*) filter (where r.delta > 0) into invalid_quantity, added_products
  from requested r left join public.cart_items item on item.cart_id = destination.id
    and item.product_id = r.product_id and item.commercial_source = 'STANDARD';
  if invalid_quantity then raise exception 'Invalid cart quantity' using errcode = '23514'; end if;

  receipt := public.transfer_estimate_to_cart_v2(source.id, target_request_key, checked_items);
  update public.estimate_cart_conversions
    set version_id = target_version_id,
      summary = summary || jsonb_build_object('selectionHash', fingerprint, 'addedProducts', added_products)
    where company_id = source.company_id and request_key = target_request_key
      and estimate_id = source.id and created_by = actor and direction = 'estimate_to_cart';
  return receipt || jsonb_build_object('addedProducts', added_products);
end;
$$;
revoke all on function public.transfer_estimate_to_project_cart(uuid,uuid,integer,uuid,uuid,text,jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.transfer_estimate_to_project_cart(uuid,uuid,integer,uuid,uuid,text,jsonb)
  to authenticated;

-- During rollout the previous build still invokes v3/v4 with a complete
-- selection and no cart ID. Retain their signatures, revision and historical
-- replay checks. Bind the active project under the same lease as the new UI.
create function private.transfer_estimate_to_current_cart(
  company uuid, version_ref uuid, revision integer, estimate_ref uuid, key_ref uuid, items jsonb
) returns jsonb language plpgsql set search_path = '' as $$
declare
  selected public.carts;
  prior public.estimate_cart_conversions;
begin
  select * into prior from public.estimate_cart_conversions c
    where c.company_id = company and c.request_key = key_ref;
  if prior.id is not null then
    if prior.created_by is distinct from auth.uid() or prior.direction <> 'estimate_to_cart'
      or prior.estimate_id <> estimate_ref or prior.version_id is distinct from version_ref then
      raise exception 'Request key is already used' using errcode = '23505';
    end if;
    return prior.summary - 'selectionHash' || jsonb_build_object('cartId', prior.cart_id, 'repeated', true);
  end if;
  if jsonb_array_length(items) is distinct from (
    select count(*) from public.estimate_items i where i.estimate_id = estimate_ref and i.line_type = 'product'
  ) then
    raise exception 'Complete estimate required' using errcode = '22023';
  end if;
  selected := private.lock_partner_cart_context(company, null, false);
  return public.transfer_estimate_to_project_cart(estimate_ref, version_ref, revision, key_ref, selected.id, null, items);
end;
$$;
revoke all on function private.transfer_estimate_to_current_cart(uuid,uuid,integer,uuid,uuid,jsonb)
  from public, anon, authenticated, service_role;

do $compat$
declare
  live text := pg_get_functiondef('public.transfer_estimate_to_cart_v4(uuid,integer,uuid,jsonb)'::regprocedure);
  accepted text := pg_get_functiondef('public.transfer_accepted_estimate_to_cart_v3(uuid,uuid,integer,uuid,jsonb)'::regprocedure);
  original constant text := 'public.transfer_estimate_to_cart_v2(';
begin
  if strpos(live, original) = 0 or strpos(accepted, original) = 0 then
    raise exception 'Unexpected legacy estimate transfer implementation';
  end if;
  execute replace(live, original,
    'private.transfer_estimate_to_current_cart(target_estimate.company_id, null, expected_estimate_revision, ');
  execute replace(accepted, original,
    'private.transfer_estimate_to_current_cart(target_estimate.company_id, target_version_id, expected_estimate_revision, ');
end;
$compat$;

commit;
