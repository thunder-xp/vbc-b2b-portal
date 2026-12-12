-- Bind repeat purchase to the displayed Multi-Cart selection. Keep the
-- existing order-line validation, STANDARD-line merge and attempt ledger.
begin;

create or replace function public.merge_order_reorder_items_into_cart_checked(
  target_order_id uuid, target_request_key uuid, target_request_fingerprint text,
  target_items jsonb, target_summary jsonb, expected_cart_id uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  company uuid;
  selected public.carts;
  fingerprint text;
  result jsonb;
begin
  select h.company_id into company from public.partner_order_history h
  where h.id = target_order_id and h.partner_visible and not h.one_c_deletion_mark;
  if company is null or not exists (
    select 1 from public.get_effective_company_permissions(company) ctx
    where ctx.user_id = auth.uid() and ctx.membership_status = 'active'
      and not ctx.is_internal_override
      and ctx.effective_permission_codes @> array['orders.view','catalog.view','cart.manage','orders.manage']
  ) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  if target_request_key is null or target_request_fingerprint is null
    or target_request_fingerprint !~ '^[0-9a-f]{64}$'
    or jsonb_typeof(target_items) is distinct from 'array'
    or jsonb_array_length(target_items) not between 1 and 200 then
    raise exception 'Invalid reorder selection' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(target_request_key::text, 0));
  selected := private.lock_partner_cart_context(company, expected_cart_id, true);
  fingerprint := encode(sha256(convert_to(
    coalesce(expected_cart_id::text, 'main') || ':' || target_request_fingerprint, 'UTF8'
  )), 'hex');

  -- A successful retry may already have filled the cart up to its limit.
  -- Replay via the existing actor/order/fingerprint checks before re-counting.
  if not exists (select 1 from public.order_reorder_attempts where request_key = target_request_key) then
    perform 1 from public.partner_order_history h
      where h.id = target_order_id and h.company_id = company
        and h.partner_visible and not h.one_c_deletion_mark for update;
    if not found then raise exception 'Forbidden' using errcode = '42501'; end if;
    if exists (
      select 1
      from jsonb_to_recordset(target_items) r(line_id uuid, product_id uuid, quantity integer)
      left join public.partner_order_history_items i
        on i.id = r.line_id and i.order_history_id = target_order_id and i.product_id = r.product_id
      left join public.catalog_products p on p.id = i.product_id and p.is_active and p.is_visible
        and lower(btrim(p.external_1c_id)) = lower(btrim(i.external_product_ref))
      where p.id is null or r.quantity is null or r.quantity not between 1 and 9999
    ) then raise exception 'REORDER_PREVIEW_CHANGED' using errcode = 'PT409'; end if;
    -- The legacy merge clamps quantities. Reject overflow instead of silently
    -- dropping demand, including repeated SKUs on separate document lines.
    if exists (
      select 1
      from jsonb_to_recordset(target_items) r(product_id uuid, quantity integer)
      left join public.cart_items c on c.cart_id = selected.id
        and c.product_id = r.product_id and c.commercial_source = 'STANDARD'
      group by r.product_id, c.quantity
      having sum(r.quantity) + coalesce(c.quantity, 0) > 9999
    ) then raise exception 'REORDER_QUANTITY_LIMIT' using errcode = 'PT409'; end if;
  end if;
  result := public.merge_order_reorder_items_into_cart(
    target_order_id, target_request_key, fingerprint, target_items, target_summary
  );
  -- Read after the merge, including retries. Never cache the badge in the
  -- attempt ledger or report a replacement main cart as the original target.
  if exists (
    select 1 from public.carts c where c.id = (result->>'cart_id')::uuid
      and c.company_id = company and c.created_by = auth.uid() and c.status = 'active'
  ) then
    result := result || jsonb_build_object('total_unit_count', public.get_active_cart_unit_count(company));
  end if;
  return result;
end;
$$;

revoke all on function public.merge_order_reorder_items_into_cart_checked(uuid,uuid,text,jsonb,jsonb,uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.merge_order_reorder_items_into_cart_checked(uuid,uuid,text,jsonb,jsonb,uuid)
  to authenticated;

commit;
