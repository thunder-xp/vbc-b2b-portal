-- A cart remains owned by (company_id, created_by). Existing rows are the
-- unnamed main cart. Keep the active/submitting index and all legacy RPCs.
begin;

alter table public.carts
  add column project_name text,
  add constraint carts_project_name_check check (
    project_name is null or (
      char_length(project_name) between 1 and 80 and project_name = btrim(project_name)
      and project_name ~ '[^[:space:]]' and project_name !~ '[[:cntrl:]]'
    )
  ),
  drop constraint carts_status_check,
  add constraint carts_status_check check (status in ('active','parked','submitting','converted','abandoned'));

create unique index carts_one_main_per_user_company_idx on public.carts(company_id, created_by)
  where project_name is null and status in ('active','parked','submitting');
create index carts_workspace_idx on public.carts(company_id, created_by, created_at, id)
  where status in ('active','parked','submitting');

-- The order keeps the original cart identity. Replenish only the completed
-- project, before the existing completion RPC would create its default cart.
create function private.reopen_converted_project_cart()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.carts(company_id, created_by, project_name)
  values (new.company_id, new.created_by, new.project_name);
  return new;
end;
$$;

revoke all on function private.reopen_converted_project_cart() from public, anon, authenticated, service_role;
create trigger reopen_converted_project_cart after update of status on public.carts
  for each row when (old.status = 'submitting' and new.status = 'converted' and new.project_name is not null)
  execute function private.reopen_converted_project_cart();

create function public.get_partner_cart_workspace(target_company_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  result jsonb;
begin
  if actor is null or public.can_manage_partner_order_company(target_company_id) is not true then
    raise exception 'Forbidden' using errcode = '42501';
  end if;

  select jsonb_build_object(
    'active_cart_id', max(c.id::text) filter (where c.status in ('active','submitting')),
    'carts', coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id, 'name', c.project_name, 'is_default', c.project_name is null,
      'position_count', c.positions, 'total_unit_count', c.units, 'submitting', c.status = 'submitting'
    ) order by c.project_name is not null, c.created_at, c.id), '[]'::jsonb)
  ) into result
  from (
    select cart.id, cart.project_name, cart.status, cart.created_at,
      count(item.id) as positions, coalesce(sum(item.quantity), 0) as units
    from public.carts cart left join public.cart_items item on item.cart_id = cart.id
    where cart.company_id = target_company_id and cart.created_by = actor
      and cart.status in ('active','parked','submitting')
    group by cart.id
  ) c;
  return result;
end;
$$;

-- Same lock order as checkout and campaign pricing. The company lease covers
-- first creation too, when there is no cart row to lock yet. An explicitly
-- null expectation may only resolve to a not-yet-created or unnamed cart.
create function private.lock_partner_cart_context(
  company uuid, expected uuid, check_selection boolean, campaign boolean default false
) returns public.carts language plpgsql set search_path = '' as $$
declare
  actor uuid := auth.uid();
  selected public.carts;
begin
  if actor is null or (case when campaign then
    public.has_permission(company, 'cart.manage') and public.has_permission(company, 'campaigns.view')
  else public.can_manage_partner_order_company(company) end) is not true then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('effective-cart-pricing:' || company::text, 0));
  select * into selected from public.carts
    where company_id = company and created_by = actor and status in ('active','submitting')
    for update;
  if selected.status = 'submitting' or (check_selection and (
    (expected is null and selected.project_name is not null)
    or (expected is not null and selected.id is distinct from expected)
  )) then
    raise exception 'CART_CONTEXT_CHANGED' using errcode = 'PT409';
  end if;
  return selected;
end;
$$;

revoke all on function private.lock_partner_cart_context(uuid,uuid,boolean,boolean)
  from public, anon, authenticated, service_role;

create function public.manage_partner_project_cart(
  target_company_id uuid, target_operation text, target_cart_id uuid default null,
  target_name text default null, confirm_non_empty boolean default false
) returns void language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  selected public.carts;
  target public.carts;
  label text := btrim(target_name);
begin
  selected := private.lock_partner_cart_context(target_company_id, null, false);
  if target_operation is null or target_operation not in ('create','select','rename','archive')
    or (target_operation in ('create','rename') and label is null) then
    raise exception 'Invalid cart operation' using errcode = '23514';
  end if;
  if target_operation = 'create' then
    if selected.id is null then
      insert into public.carts(company_id, created_by, status) values (target_company_id, actor, 'parked');
    else
      update public.carts set status = 'parked' where id = selected.id;
    end if;
    insert into public.carts(company_id, created_by, project_name) values (target_company_id, actor, label);
    return;
  end if;

  select * into target from public.carts
    where id = target_cart_id and company_id = target_company_id and created_by = actor
      and status in ('active','parked') for update;
  if target.id is null then
    raise exception 'Cart was not found' using errcode = 'P0002';
  end if;
  if target_operation = 'select' then
    if target.id is distinct from selected.id then
      update public.carts set status = 'parked' where id = selected.id;
      update public.carts set status = 'active' where id = target.id;
    end if;
  elsif target.project_name is null then
    raise exception 'CART_DEFAULT_PROTECTED' using errcode = '23514';
  elsif target_operation = 'rename' then
    update public.carts set project_name = label where id = target.id;
  else
    if confirm_non_empty is not true and exists (select 1 from public.cart_items where cart_id = target.id) then
      raise exception 'CART_NOT_EMPTY' using errcode = '23514';
    end if;
    update public.carts set status = 'abandoned' where id = target.id;
    if target.id = selected.id then
      update public.carts set status = 'active'
        where company_id = target_company_id and created_by = actor and status = 'parked' and project_name is null;
      if not found then raise exception 'Main cart is missing' using errcode = '23514'; end if;
    end if;
  end if;
end;
$$;

create function public.add_partner_cart_item_checked(
  target_company_id uuid, target_product_id uuid, added_quantity integer, expected_cart_id uuid
) returns public.cart_items language plpgsql security definer set search_path = '' as $$
begin
  perform private.lock_partner_cart_context(target_company_id, expected_cart_id, true);
  return public.add_partner_cart_item(target_company_id, target_product_id, added_quantity);
end;
$$;

create function public.add_partner_cart_items_checked(
  target_company_id uuid, target_items jsonb, expected_cart_id uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform private.lock_partner_cart_context(target_company_id, expected_cart_id, true);
  return public.add_partner_cart_items(target_company_id, target_items);
end;
$$;

create function public.add_commercial_campaign_item_to_cart_checked(
  p_company_id uuid, p_campaign_item_id uuid, p_publication_version integer,
  p_quantity integer, p_request_id uuid, expected_cart_id uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform private.lock_partner_cart_context(p_company_id, expected_cart_id, true, true);
  return public.add_commercial_campaign_item_to_cart_v2(
    p_company_id, p_campaign_item_id, p_publication_version, p_quantity, p_request_id
  );
end;
$$;

create function public.complete_commercial_campaign_bundle_checked(
  p_company_id uuid, p_campaign_id uuid, p_publication_version integer, p_request_id uuid, expected_cart_id uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform private.lock_partner_cart_context(p_company_id, expected_cart_id, true, true);
  return public.complete_commercial_campaign_bundle_v2(
    p_company_id, p_campaign_id, p_publication_version, p_request_id
  );
end;
$$;

create function public.transfer_partner_cart_item(
  target_company_id uuid, target_item_id uuid, target_cart_id uuid, target_mode text
) returns void language plpgsql security definer set search_path = '' as $$
declare
  selected public.carts;
  source_item public.cart_items;
  added public.cart_items;
  added_id uuid;
  pricing jsonb;
begin
  selected := private.lock_partner_cart_context(target_company_id, null, false);
  if target_mode is null or target_mode not in ('move','copy') then
    raise exception 'Invalid transfer mode' using errcode = '23514';
  end if;
  perform 1 from public.carts where id = target_cart_id and company_id = target_company_id
    and created_by = auth.uid() and status = 'parked' for update;
  if not found then raise exception 'Cart was not found' using errcode = 'P0002'; end if;
  select * into source_item from public.cart_items
    where cart_id = selected.id and id = target_item_id for update;
  if source_item.id is null then raise exception 'Cart item was not found' using errcode = 'P0002'; end if;

  -- Never split linked reward/qualifier/bundle mechanics or detach an
  -- estimate's governed quantities. Legacy attributed STANDARD rows are not
  -- silently downgraded to ordinary product entries.
  if (source_item.commercial_source = 'STANDARD' and source_item.campaign_id is not null)
    or source_item.campaign_mechanic_type not in ('legacy_promo','quantity_threshold_promo')
    or exists (select 1 from public.cart_item_sources where cart_item_id = source_item.id) then
    raise exception 'CART_ITEM_LINKED' using errcode = '23514';
  end if;

  -- Only this transaction sees the temporary selection. The existing add
  -- and price RPCs re-check publication, permissions, limits and pricing
  -- against the destination quantities. No price or review is copied.
  update public.carts set status = 'parked' where id = selected.id;
  update public.carts set status = 'active' where id = target_cart_id;
  if source_item.commercial_source = 'CAMPAIGN' then
    added_id := (public.add_commercial_campaign_item_to_cart_v2(
      target_company_id, source_item.campaign_item_id, source_item.campaign_publication_version,
      source_item.quantity, gen_random_uuid()
    )->>'cartItemId')::uuid;
  else
    added := public.add_partner_cart_item(target_company_id, source_item.product_id, source_item.quantity);
    added_id := added.id;
  end if;
  pricing := public.resolve_partner_cart_prices_internal_v1(target_cart_id, null, false);
  if not exists (
    select 1 from jsonb_array_elements(pricing->'items') line
    where line->>'cartItemId' = added_id::text and line->'price'->>'id' is not null
  ) then
    raise exception 'ORDER_PRICE_CHANGED' using errcode = 'PT409';
  end if;
  update public.carts set status = 'parked' where id = target_cart_id;
  update public.carts set status = 'active' where id = selected.id;
  if target_mode = 'move' then delete from public.cart_items where id = source_item.id; end if;
end;
$$;

revoke all on function
  public.get_partner_cart_workspace(uuid),
  public.manage_partner_project_cart(uuid,text,uuid,text,boolean),
  public.add_partner_cart_item_checked(uuid,uuid,integer,uuid),
  public.add_partner_cart_items_checked(uuid,jsonb,uuid),
  public.add_commercial_campaign_item_to_cart_checked(uuid,uuid,integer,integer,uuid,uuid),
  public.complete_commercial_campaign_bundle_checked(uuid,uuid,integer,uuid,uuid),
  public.transfer_partner_cart_item(uuid,uuid,uuid,text)
  from public, anon, authenticated, service_role;
grant execute on function
  public.get_partner_cart_workspace(uuid),
  public.manage_partner_project_cart(uuid,text,uuid,text,boolean),
  public.add_partner_cart_item_checked(uuid,uuid,integer,uuid),
  public.add_partner_cart_items_checked(uuid,jsonb,uuid),
  public.add_commercial_campaign_item_to_cart_checked(uuid,uuid,integer,integer,uuid,uuid),
  public.complete_commercial_campaign_bundle_checked(uuid,uuid,integer,uuid,uuid),
  public.transfer_partner_cart_item(uuid,uuid,uuid,text)
  to authenticated;

commit;
