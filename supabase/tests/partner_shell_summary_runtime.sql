-- Isolated vat-multicart QA fixtures only. All simulated state changes roll back.
begin;
set local plpgsql.check_asserts = on;
set local lock_timeout = '2s';

do $$
declare
  actor uuid;
  company uuid;
  other_company uuid;
  other_actor uuid;
  member_id uuid;
  label text;
  summary jsonb;
  full_cart jsonb;
  selected uuid;
  destination uuid;
  item uuid;
  qty integer;
  units integer;
  state_name text;
  original_ref text;
begin
  if current_setting('application_name') <> 'partner-shell-disposable' then
    raise exception 'Requires disposable vat-multicart QA fixtures and PGAPPNAME=partner-shell-disposable';
  end if;
  assert not has_function_privilege('anon','public.get_partner_shell_summary_v1(uuid)','EXECUTE');
  assert has_function_privilege('authenticated','public.get_partner_shell_summary_v1(uuid)','EXECUTE');
  assert not has_table_privilege('authenticated', 'public.partner_order_history_bootstrap_state', 'SELECT');
  assert not exists (
    select from pg_proc p, lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) acl
    where p.oid in ('public.get_partner_shell_summary_v1(uuid)'::regprocedure,
                    'private.partner_shell_summary_v1(uuid)'::regprocedure)
      and (acl.grantee = 0 or has_function_privilege('anon',p.oid,'EXECUTE')
        or has_function_privilege('service_role',p.oid,'EXECUTE')
        or p.prosecdef <> (p.pronamespace='private'::regnamespace)
        or not coalesce(p.proconfig @> array['search_path=""'],false))
  );
  select m.user_id, m.company_id into strict actor, company
    from public.company_memberships m join auth.users u on u.id=m.user_id
    where u.email='b2b-qa-partner@example.test' and m.status='active';
  select m.user_id, m.company_id, m.id into strict other_actor, other_company, member_id
    from public.company_memberships m join auth.users u on u.id=m.user_id
    where u.email='b2b-qa-employee@example.test' and m.status='active';
  assert company <> other_company;

  perform set_config('request.jwt.claim.sub',actor::text,true);
  set local role authenticated;
  begin
    perform public.get_partner_shell_summary_v1(other_company);
    raise exception 'Cross-company access';
  exception when insufficient_privilege then null;
  end;
  select t.name into strict label from public.price_types t join public.partner_companies c
    on c.external_1c_price_type_id=t.external_ref where t.is_active and c.id=company;
  summary := public.get_partner_shell_summary_v1(company);
  assert summary->>'priceName'=label;
  full_cart := public.get_partner_cart_workspace(company);
  selected := (full_cart->>'active_cart_id')::uuid;
  assert (summary#>>'{cart,active}')::uuid=selected;
  assert summary#>'{cart,choices}' = (
    select jsonb_agg(jsonb_build_array(c->'id',c->'name',c->'position_count') order by n)
    from jsonb_array_elements(full_cart->'carts') with ordinality as rows(c,n));
  select (c->>'total_unit_count')::int into strict units from jsonb_array_elements(full_cart->'carts') c
    where (c->>'id')::uuid=selected;
  assert (summary#>>'{cart,units}')::int=units;
  assert summary->>'needsBootstrap'='false';
  assert public.enqueue_partner_order_history_bootstrap(company,'first_access',actor,false)->>'enqueued'='false';

  -- Create, select, copy and move through the existing commercial RPCs.
  perform public.manage_partner_project_cart(company,'create',null,'Wave 2 QA');
  destination := (public.get_partner_shell_summary_v1(company)#>>'{cart,active}')::uuid;
  assert destination<>selected;
  perform public.manage_partner_project_cart(company,'select',selected);
  reset role;
  select i.id, i.quantity into strict item, qty from public.cart_items i
    where i.cart_id=selected and i.commercial_source='STANDARD' and i.campaign_id is null
      and not exists(select from public.cart_item_sources s where s.cart_item_id=i.id) limit 1;
  set local role authenticated;
  perform public.transfer_partner_cart_item(company,item,destination,'copy');
  assert (public.get_partner_shell_summary_v1(company)#>>'{cart,units}')::int=units;
  perform public.transfer_partner_cart_item(company,item,destination,'move');
  assert (public.get_partner_shell_summary_v1(company)#>>'{cart,units}')::int=units-qty;
  perform public.manage_partner_project_cart(company,'select',destination);
  assert (public.get_partner_shell_summary_v1(company)#>>'{cart,units}')::int=2*qty;
  reset role;
  raise notice 'PASS price, project ordering, units, create/select/copy/move, foreign company';

  select one_c_counterparty_ref into strict original_ref from public.partner_order_history_bootstrap_state where company_id=company;
  foreach state_name in array array['queued','running','succeeded','failed_terminal','failed_retryable','stale'] loop
    update public.partner_order_history_bootstrap_state set status=state_name, next_retry_at=now()+interval '1 hour' where company_id=company;
    assert (public.get_partner_shell_summary_v1(company)->>'needsBootstrap')::boolean=(state_name='stale');
  end loop;
  update public.partner_order_history_bootstrap_state set status='failed_retryable', next_retry_at=now() where company_id=company;
  assert public.get_partner_shell_summary_v1(company)->>'needsBootstrap'='true';
  assert public.enqueue_partner_order_history_bootstrap(company,'first_access',actor,false)->>'enqueued'='true';
  assert public.get_partner_shell_summary_v1(company)->>'needsBootstrap'='false';
  update public.partner_order_history_bootstrap_state set status='succeeded', one_c_counterparty_ref=gen_random_uuid() where company_id=company;
  assert public.get_partner_shell_summary_v1(company)->>'needsBootstrap'='true';
  update public.partner_order_history_bootstrap_state set one_c_counterparty_ref=original_ref,
    company_id=(select c.id from public.partner_companies c where not exists(
      select from public.partner_order_history_bootstrap_state b where b.company_id=c.id) limit 1) where company_id=company;
  assert public.get_partner_shell_summary_v1(company)->>'needsBootstrap'='true';
  assert public.enqueue_partner_order_history_bootstrap(company,'first_access',actor,false)->>'enqueued'='true';
  assert public.enqueue_partner_order_history_bootstrap(company,'first_access',actor,false)->>'enqueued'='false';
  raise notice 'PASS initial history, duplicate, retry, remap and all bootstrap states';

  perform set_config('request.jwt.claim.sub',other_actor::text,true);
  summary := public.get_partner_shell_summary_v1(other_company);
  assert jsonb_array_length(summary#>'{cart,choices}')>0;
  assert not exists (select from jsonb_array_elements(summary#>'{cart,choices}') x
    join public.carts c on c.id=(x->>0)::uuid where c.created_by<>other_actor or c.company_id<>other_company);
  insert into public.membership_permission_overrides(membership_id,permission_id,effect,created_by)
    select member_id,p.id,'deny',other_actor from public.permissions p
    where p.code in ('orders.manage','pricing.partner_price.view','orders.view')
    on conflict (membership_id,permission_id) do update set effect='deny';
  summary := public.get_partner_shell_summary_v1(other_company);
  assert summary->'priceName'='null'::jsonb and summary->'cart'='null'::jsonb and summary->>'needsBootstrap'='false';
  raise notice 'PASS actor isolation, permission revocation and anon ACL';

  -- Change only this fixture's membership within the rollback transaction.
  update public.company_memberships set status='suspended' where id=member_id;
  insert into public.company_memberships(user_id,company_id,role_id,status)
    select other_actor,company,m.role_id,'active' from public.company_memberships m where m.id=member_id;
  set local role authenticated;
  begin
    perform public.get_partner_shell_summary_v1(other_company);
    raise exception 'Previous company still accessible';
  exception when insufficient_privilege then null;
  end;
  summary := public.get_partner_shell_summary_v1(company);
  assert summary#>'{cart,choices}'='[]'::jsonb;
  assert summary->>'priceName'=label;
  perform set_config('request.jwt.claim.sub','',true);
  begin
    perform public.get_partner_shell_summary_v1(company);
    raise exception 'Missing identity accepted';
  exception when insufficient_privilege then null;
  end;
  reset role;
  raise notice 'PASS switched company, suspended membership and missing identity';
end;
$$;
rollback;
