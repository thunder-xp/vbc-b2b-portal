-- Copy from the locked draft only. The add-items RPC deliberately starts new
-- catalog rows at direct pricing and cannot retain external links or discounts.
create function public.copy_estimate_items(
  target_estimate_id uuid,
  target_item_ids uuid[],
  expected_revision integer,
  target_request_key uuid
) returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  target public.estimates;
  prior public.estimate_line_insertions;
  fingerprint text;
  starting_position integer;
  line_count integer;
  copied_ids uuid[];
  previous_bulk text := current_setting('app.estimate_bulk_operation', true);
begin
  select * into target from public.estimates where id = target_estimate_id for update;
  if auth.uid() is null or target.id is null or target.status <> 'draft'
     or not public.can_access_estimates(target.company_id, 'estimates.manage')
     or not public.can_access_estimates(target.company_id, 'estimates.pricing.manage') then
    raise exception 'Estimate draft is not available.' using errcode = '42501';
  end if;
  if target_request_key is null or coalesce(cardinality(target_item_ids), 0) not between 1 and 100
     or cardinality(target_item_ids) <> (select count(distinct id) from unnest(target_item_ids) as items(id)) then
    raise exception 'Invalid estimate line selection.' using errcode = '22023';
  end if;

  fingerprint := encode(sha256(convert_to(jsonb_build_array('copy', expected_revision, target_item_ids)::text, 'UTF8')), 'hex');
  select * into prior from public.estimate_line_insertions
    where estimate_id = target.id and request_key = target_request_key;
  if found then
    if prior.created_by <> auth.uid() or prior.request_fingerprint <> fingerprint then
      raise exception 'Request key was reused with different data.' using errcode = '22023';
    end if;
    return cardinality(prior.estimate_item_ids);
  end if;
  if target.revision is distinct from expected_revision then
    raise exception 'Estimate was changed by another session.' using errcode = '40001';
  end if;
  select coalesce(max(position), 0), count(*) into starting_position, line_count
    from public.estimate_items where estimate_id = target.id;
  if line_count + cardinality(target_item_ids) > 500 then
    raise exception 'Too many estimate lines.' using errcode = '22023';
  end if;

  perform set_config('app.estimate_bulk_operation', 'true', true);
  with copied as (
    insert into public.estimate_items (
      estimate_id, section_id, line_type, product_id, service_id, external_nomenclature_id, position,
      sku_snapshot, product_name_snapshot, source_unit_price, source_currency_code, source_snapshot_at,
      pricing_mode, pricing_input_value, internal_cost_unit_price, converted_cost_unit_price,
      exchange_rate, exchange_rate_effective_date, line_discount_percent, description, quantity, unit, selling_unit_price
    )
    select target.id, item.section_id, item.line_type, item.product_id, item.service_id, item.external_nomenclature_id,
      starting_position + row_number() over (order by item.position),
      item.sku_snapshot, item.product_name_snapshot, item.source_unit_price, item.source_currency_code, item.source_snapshot_at,
      item.pricing_mode, item.pricing_input_value, item.internal_cost_unit_price, item.converted_cost_unit_price,
      item.exchange_rate, item.exchange_rate_effective_date, item.line_discount_percent, item.description, item.quantity, item.unit, item.selling_unit_price
    from public.estimate_items item
    join public.estimate_sections section on section.id = item.section_id and section.estimate_id = target.id
    where item.estimate_id = target.id and item.id = any(target_item_ids)
    returning id
  ) select array_agg(id) into copied_ids from copied;
  if cardinality(copied_ids) is distinct from cardinality(target_item_ids) then
    raise exception 'Invalid estimate line selection.' using errcode = '22023';
  end if;
  perform set_config('app.estimate_bulk_operation', coalesce(previous_bulk, 'false'), true);
  perform public.recalculate_estimate_totals(target.id);
  insert into public.estimate_events(estimate_id, actor_user_id, event_type)
    values (target.id, auth.uid(), 'line_added');
  insert into public.estimate_line_insertions(estimate_id, request_key, request_fingerprint, estimate_item_ids, created_by)
    values (target.id, target_request_key, fingerprint, copied_ids, auth.uid());
  return cardinality(copied_ids);
end;
$$;

revoke all on function public.copy_estimate_items(uuid, uuid[], integer, uuid) from public, anon, service_role;
grant execute on function public.copy_estimate_items(uuid, uuid[], integer, uuid) to authenticated;
