-- Read-only cabinet projection. No side effects on carts, prices or bootstrap state.
-- The caller supplies only the company selected by the server. Recheck membership
-- and all visibility decisions here, including when called directly over PostgREST.
-- Bootstrap state has no client SELECT grant. As in get_partner_cart_workspace,
-- enforce orders.manage + actor ownership once, even for many parked carts.
-- Keep privileged execution in the unexposed schema. No schema or table grants.
create function private.partner_shell_summary_v1(target_company_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  permissions text[];
  company_ref text;
  price_ref text;
  price_name text;
  cart_header jsonb;
  needs_bootstrap boolean := false;
begin
  select access.effective_permission_codes, company.external_1c_id, company.external_1c_price_type_id
    into permissions, company_ref, price_ref
  from public.get_effective_company_permissions(target_company_id) access
  join public.partner_companies company on company.id = access.company_id
  where access.user_id = actor and access.company_id = target_company_id
    and not access.is_internal_override and access.membership_status = 'active'
    and access.profile_status = 'active' and company.status = 'active';

  if actor is null or permissions is null then
    raise exception 'Forbidden' using errcode = '42501';
  end if;

  if 'pricing.partner_price.view' = any(permissions) then
    select t.name into price_name from public.price_types t
    where t.external_ref = price_ref and t.is_active;
  end if;

  if 'orders.manage' = any(permissions) then
    -- Selectors/estimates need project names and line counts. Only the current
    -- cart needs a unit total. Never load product identities or prices here.
    select jsonb_build_object(
      'active', max(c.id::text) filter (where c.status in ('active','submitting')),
      'submitting', coalesce(bool_or(c.status = 'submitting'), false),
      'units', coalesce(max(c.units), 0),
      'choices', coalesce(jsonb_agg(jsonb_build_array(c.id, c.project_name, c.positions)
        order by c.project_name is not null, c.created_at, c.id), '[]'::jsonb)
    ) into cart_header
    from (
      select cart.id, cart.project_name, cart.status, cart.created_at,
        count(item.cart_id) as positions,
        sum(item.quantity) filter (where cart.status in ('active','submitting')) as units
      from public.carts cart
      left join public.cart_items item on item.cart_id = cart.id
      where cart.company_id = target_company_id and cart.created_by = actor
        and cart.status in ('active','parked','submitting')
      group by cart.id
    ) c;
  end if;

  if 'orders.view' = any(permissions) then
    -- Only skip known no-ops from enqueue_partner_order_history_bootstrap.
    -- Leave validation, locking, retries, mapping changes and writes to that RPC.
    needs_bootstrap := not exists (
      select from public.partner_order_history_bootstrap_state b
      where b.company_id = target_company_id
        and lower(b.one_c_counterparty_ref) = lower(company_ref)
        and (b.status in ('queued','running','succeeded','failed_terminal')
          or (b.status = 'failed_retryable' and b.next_retry_at > now()))
    );
  end if;
  return jsonb_build_object('priceName', price_name, 'cart', cart_header, 'needsBootstrap', needs_bootstrap);
end;
$$;

revoke all on function private.partner_shell_summary_v1(uuid) from public, anon, service_role;
grant execute on function private.partner_shell_summary_v1(uuid) to authenticated;

-- Bind the private function at definition time. The API role needs no USAGE
-- on private and cannot pass an actor, price reference or permission list.
create function public.get_partner_shell_summary_v1(target_company_id uuid)
returns jsonb language sql stable security invoker set search_path = ''
return private.partner_shell_summary_v1(target_company_id);

revoke all on function public.get_partner_shell_summary_v1(uuid) from public, anon, service_role;
grant execute on function public.get_partner_shell_summary_v1(uuid) to authenticated;
