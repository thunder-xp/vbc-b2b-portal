-- Disposable partner QA fixture only. PGAPPNAME=partner-watch-disposable psql -X -v ON_ERROR_STOP=1 ...
begin;
set local plpgsql.check_asserts = on;
set local request.jwt.claim.role = 'service_role';
set local request.jwt.claims = '{"role":"service_role"}';

do $test$
declare
  company constant uuid := 'ba500000-0000-4000-8000-000000000001';
  partner constant uuid := 'aa500000-0000-4000-8000-000000000002';
  projector constant regprocedure := 'public.process_partner_product_transitions(uuid,integer)'::regprocedure;
  batch uuid := gen_random_uuid();
  product uuid;
  cart_product uuid;
  price_type text;
  outcome jsonb;
  codes text[];
begin
  if current_setting('application_name') <> 'partner-watch-disposable' then
    raise exception 'Disposable product watch fixture required';
  end if;
  assert not has_function_privilege('authenticated',projector,'execute');
  assert not has_function_privilege('anon',projector,'execute');
  assert has_function_privilege('service_role',projector,'execute');
  select external_1c_price_type_id into strict price_type from public.partner_companies where id=company;
  assert public.notification_user_has_permission(partner,company,'pricing.partner_price.view');

  -- Choose one list-only product and one with both cart and list intent.
  with qa as (
    select p.id, exists (
      select 1 from public.cart_items ci join public.carts c on c.id=ci.cart_id
      where ci.product_id=p.id and c.company_id=company and c.created_by=partner and c.status='active'
    ) as in_cart
    from public.catalog_products p where p.sku in ('QA001','QA002','QA003') and p.is_active and p.is_visible
  )
  select (select id from qa where not in_cart limit 1), (select id from qa where in_cart limit 1)
  into product, cart_product;
  assert product is not null and cart_product is not null, 'Need QA products inside and outside the active cart';

  with lists as (
    insert into public.purchasing_lists(company_id,created_by,updated_by,name)
    values(company,partner,partner,'Watch QA A'),(company,partner,partner,'Watch QA B')
    returning id
  )
  insert into public.purchasing_list_items(list_id,product_id,quantity,position)
  select lists.id, p.id, 1, p.pos from lists cross join (values(product,1),(cart_product,2)) p(id,pos);

  insert into public.partner_notification_preferences(company_id,user_id,event_group)
  values(company,partner,'products')
  on conflict (company_id,user_id,event_group) do update
    set in_app_enabled=true, delivery_mode='immediate', limit_daily=false;

  insert into public.partner_product_transition_events(
    product_id,transition_type,previous_state_safe,new_state_safe,source_sync_id,source_version,fingerprint
  )
  select x.id, 'availability_changed', x.before_state, x.after_state, batch, batch::text,
    encode(sha256(convert_to(batch::text || x.id::text || x.after_state,'UTF8')),'hex')
  from (values (product,'unavailable','expected'),(product,'expected','in_stock'),
               (cart_product,'in_stock','unavailable')) x(id,before_state,after_state);
  insert into public.partner_product_transition_events(
    product_id,transition_type,previous_state_safe,new_state_safe,source_sync_id,source_version,fingerprint,
    previous_value_fingerprint,new_value_fingerprint,price_context_type,external_price_type_ref
  )
  select product,'price_changed','available','available',batch,batch::text,
    encode(sha256(convert_to(batch::text || ref,'UTF8')),'hex'), repeat('a',64),repeat('b',64),'price_type',ref
  from unnest(array[price_type,gen_random_uuid()::text]) ref;

  set local role service_role;
  outcome := public.process_partner_product_transitions(batch,500);
  reset role;
  assert outcome->>'status'='succeeded' and (outcome->>'transitionsProcessed')::integer=5, outcome::text;
  select array_agg(n.event_code order by n.event_code) into codes
  from public.partner_notifications n
    join public.partner_notification_events e on e.id=n.source_event_id
    join public.partner_product_transition_events t on t.id=e.source_event_id
  where t.source_sync_id=batch and n.company_id=company and n.recipient_user_id=partner;
  assert codes=array['cart_product_availability_changed','watched_product_arrived',
    'watched_product_expected_arrival_added','watched_product_price_changed'], 'Incorrect watcher recipients or duplicate alerts';
  assert not exists (
    select 1 from public.partner_notifications n join public.partner_notification_events e on e.id=n.source_event_id
      join public.partner_product_transition_events t on t.id=e.source_event_id
    where t.source_sync_id=batch and n.company_id=company and n.recipient_user_id=partner and (
      (t.transition_type='price_changed' and t.external_price_type_ref<>price_type)
      or (t.product_id=cart_product and (not n.mandatory or n.action_url<>'/cabinet/cart'))
      or (t.product_id=product and (n.mandatory or n.action_url not like '/cabinet/catalog/%'))
    )
  ), 'Unauthorized price or wrong cart precedence';

  -- Simulate a retried batch in this transaction. The function normally drops
  -- its own temporary tables at transaction end between worker calls.
  drop table pg_temp.product_notification_candidates, pg_temp.product_transition_batch;
  update public.partner_product_transition_events set processing_status='failed' where source_sync_id=batch;
  set local role service_role;
  outcome := public.process_partner_product_transitions(batch,500);
  reset role;
  assert outcome->>'status'='succeeded' and (outcome->>'notificationsCreated')::integer=0
    and (outcome->>'deduplicated')::integer>=4, outcome::text;
end
$test$;
rollback;
