begin;

-- Keep the existing RPC for clients running during the rollout. Filter before
-- the keyset limit. Resolve current catalog links only for the visible page.
create function public.list_partner_notifications_v2(
  p_company_id uuid, p_event_group text default null, p_read boolean default null,
  p_cursor_occurred_at timestamptz default null, p_cursor_id uuid default null,
  p_page_size integer default 20
)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  page_size integer := least(greatest(coalesce(p_page_size,20),1),50);
  actor uuid := auth.uid();
  result jsonb;
begin
  if actor is null or public.has_active_notification_membership(p_company_id,actor) is not true then
    raise exception 'Notification access denied.' using errcode='42501';
  end if;
  if (p_cursor_occurred_at is null)<>(p_cursor_id is null) or p_event_group not in (
    'orders','shipments','company_access','products','commercial','documents','service','support','installation','finance'
  ) then
    raise exception 'Notification filter is invalid.' using errcode='22023';
  end if;

  with page as materialized (
    select n.* from public.partner_notifications n
    where n.company_id=p_company_id and n.recipient_user_id=actor
      and n.dismissed_at is null and n.archived_at is null and n.expires_at>now()
      and (p_event_group is null or n.event_group=p_event_group)
      and (p_read is null or (n.read_at is not null)=p_read)
      and (p_cursor_occurred_at is null or (n.occurred_at,n.id)<(p_cursor_occurred_at,p_cursor_id))
    order by n.occurred_at desc,n.id desc limit page_size+1
  ), visible as (
    select * from page order by occurred_at desc,id desc limit page_size
  )
  select jsonb_build_object(
    'unreadCount',(select count(*) from public.partner_notifications n
      where n.company_id=p_company_id and n.recipient_user_id=actor and n.read_at is null
        and n.dismissed_at is null and n.archived_at is null and n.expires_at>now()),
    'items',coalesce(jsonb_agg(jsonb_build_object(
      'id',v.id,'eventCode',v.event_code,'eventGroup',v.event_group,
      'severity',v.severity,'mandatory',v.mandatory,'title',v.title,
      'message',v.message,'actionLabel',v.action_label,
      'productId',product.id,'productName',product.name,
      'actionUrl',case when v.event_group='products' and v.entity_type='product'
        then '/cabinet/catalog/' || product.slug else v.action_url end,
      'occurredAt',v.occurred_at,'readAt',v.read_at,'dismissedAt',v.dismissed_at,'expiresAt',v.expires_at
    ) order by v.occurred_at desc,v.id desc),'[]'::jsonb),
    'nextCursor',case when (select count(*) from page)>page_size then (
      select jsonb_build_object('occurredAt',tail.occurred_at,'id',tail.id)
      from visible tail order by tail.occurred_at,tail.id limit 1
    ) else null end
  ) into result from visible v
    left join public.catalog_products product on v.event_group='products' and v.entity_type='product'
      and product.id=v.entity_id and product.is_active and product.is_visible and nullif(product.slug,'') is not null;
  return result;
end $$;

-- IDs come from a single page. Only the authenticated recipient can change
-- their copy. Neither the source event nor another recipient is modified.
create function public.update_partner_notification_selection(
  p_company_id uuid, p_ids uuid[], p_operation text
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  cutoff timestamptz := statement_timestamp();
  changed uuid[];
  unread integer;
begin
  if actor is null or public.has_active_notification_membership(p_company_id,actor) is not true then
    raise exception 'Notification access denied.' using errcode='42501';
  end if;
  if p_operation is null or p_operation not in ('read','hide') or coalesce(cardinality(p_ids),0) not between 1 and 50 then
    raise exception 'Invalid notification selection.' using errcode='22023';
  end if;
  with modified as (
    update public.partner_notifications n
    set read_at=coalesce(n.read_at,cutoff),
        dismissed_at=case when p_operation='hide' then cutoff end
    where n.recipient_user_id=actor and n.company_id=p_company_id and n.id=any(p_ids)
      and n.occurred_at<=cutoff and n.expires_at>cutoff and n.dismissed_at is null and n.archived_at is null
      and ((p_operation='read' and n.read_at is null) or
        (p_operation='hide' and not n.mandatory and n.severity<>'critical' and n.event_group<>'finance'))
    returning n.id
  ) select coalesce(array_agg(id),'{}') into changed from modified;

  select count(*) into unread from public.partner_notifications n
  where n.company_id=p_company_id and n.recipient_user_id=actor and n.read_at is null
    and n.dismissed_at is null and n.archived_at is null and n.expires_at>cutoff;
  return jsonb_build_object('ids',changed,'unreadCount',unread,'markedAt',cutoff);
end $$;

-- Retain single-item API compatibility. Apply the same non-dismissible guard.
create or replace function public.dismiss_partner_notification(p_company_id uuid,p_notification_id uuid)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare dismissed timestamptz;
begin
  if auth.uid() is null or public.has_active_notification_membership(p_company_id,auth.uid()) is not true then
    raise exception 'Notification access denied.' using errcode='42501';
  end if;
  update public.partner_notifications n
  set dismissed_at=coalesce(n.dismissed_at,now()), read_at=coalesce(n.read_at,now())
  where n.id=p_notification_id and n.company_id=p_company_id and n.recipient_user_id=auth.uid()
    and not n.mandatory and n.severity<>'critical' and n.event_group<>'finance'
  returning n.dismissed_at into dismissed;
  if dismissed is null then
    raise exception 'Notification cannot be dismissed.' using errcode='42501';
  end if;
  return dismissed;
end $$;

alter table public.partner_notification_preferences
  drop constraint partner_notification_preferences_mandatory_check,
  add constraint partner_notification_preferences_mandatory_check check (
    event_group in ('products','documents','commercial') or in_app_enabled
  ),
  add column disabled_opportunities text[] not null default '{}',
  add column limit_daily boolean not null default false,
  add column last_limited_at timestamptz,
  add constraint partner_notification_daily_optional check (
    not limit_daily or event_group in ('products','documents','commercial')
  ),
  add constraint partner_notification_recommendation_options check (
    cardinality(disabled_opportunities)=0 or (event_group='commercial' and disabled_opportunities <@ array[
      'repeat_purchase_available','watched_product_back_in_stock','relevant_product_arrival_confirmed',
      'relevant_product_price_decreased','purchase_template_ready','previous_order_repeatable',
      'relevant_merchandising_offer','relevant_product_low_stock','source_product_low_stock_with_available_analog',
      'related_product'
    ])
  );

create function public.get_partner_notification_preferences_v2(p_company_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare actor uuid := auth.uid();
begin
  if actor is null or public.has_active_notification_membership(p_company_id,actor) is not true then
    raise exception 'Notification access denied.' using errcode='42501';
  end if;
  return (select jsonb_agg(jsonb_build_object(
      'eventGroup',g.event_group,'inAppEnabled',coalesce(p.in_app_enabled,true),
      'emailEnabled',coalesce(p.email_enabled,false),'deliveryMode',coalesce(p.delivery_mode,'immediate'),
      'limitDaily',coalesce(p.limit_daily,false),'disabledOpportunities',coalesce(p.disabled_opportunities,'{}')
    ) order by g.ordinality)
    from unnest(array['commercial','products','documents','orders','shipments','company_access',
      'service','support','installation','finance']) with ordinality g(event_group,ordinality)
    left join public.partner_notification_preferences p
      on p.company_id=p_company_id and p.user_id=actor and p.event_group=g.event_group);
end $$;

-- A single explicit choice per request. Never overwrite another setting,
-- an external delivery flag, or an opt-out when changing the frequency.
create function public.set_partner_notification_choice(
  p_company_id uuid, p_event_group text, p_choice text, p_enabled boolean
)
returns void language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid();
begin
  if actor is null or public.has_active_notification_membership(p_company_id,actor) is not true then
    raise exception 'Notification access denied.' using errcode='42501';
  end if;
  if p_enabled is null or p_event_group is null or p_event_group not in ('commercial','products','documents')
    or p_choice is null or p_choice not in ('in_app','limit_daily','repeat_purchase_available',
      'watched_product_back_in_stock','relevant_product_arrival_confirmed','relevant_product_price_decreased',
      'purchase_template_ready','previous_order_repeatable','relevant_merchandising_offer',
      'relevant_product_low_stock','source_product_low_stock_with_available_analog','related_product')
    or (p_event_group<>'commercial' and p_choice not in ('in_app','limit_daily')) then
    raise exception 'Invalid notification choice.' using errcode='22023';
  end if;

  insert into public.partner_notification_preferences as p(
    company_id,user_id,event_group,in_app_enabled,delivery_mode,limit_daily,disabled_opportunities
  ) values (p_company_id,actor,p_event_group,p_choice<>'in_app' or p_enabled,
    case when p_choice='in_app' and not p_enabled then 'off' else 'immediate' end,
    p_choice='limit_daily' and p_enabled,
    case when p_choice not in ('in_app','limit_daily') and not p_enabled then array[p_choice] else '{}' end)
  on conflict(company_id,user_id,event_group) do update set
    in_app_enabled=case when p_choice='in_app' then excluded.in_app_enabled else p.in_app_enabled end,
    delivery_mode=case when p_choice='in_app' then excluded.delivery_mode else p.delivery_mode end,
    limit_daily=case when p_choice='limit_daily' then p_enabled else p.limit_daily end,
    disabled_opportunities=case
      when p_choice in ('in_app','limit_daily') then p.disabled_opportunities
      when p_enabled then array_remove(p.disabled_opportunities,p_choice)
      when p_choice=any(p.disabled_opportunities) then p.disabled_opportunities
      else array_append(p.disabled_opportunities,p_choice) end,
    updated_at=now();
end $$;

-- This is an opt-in in-app cooldown, not a digest. Reserve the interval
-- atomically per recipient and category AFTER the deduplicated insert. A
-- retried event cannot consume a second interval or reappear after expiry.
alter table public.partner_notifications
  drop constraint partner_notifications_archive_state_check,
  add constraint partner_notifications_archive_state_check check (
    (archived_at is null and archive_reason is null) or
    (archived_at is not null and archive_reason in (
      'historical_document_backfill','duplicate_business_state','obsolete_technical','preference_suppression'
    ))
  );

create function public.enforce_partner_notification_frequency()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  with candidates as materialized (
    select n.id,n.company_id,n.recipient_user_id,n.event_group,
      row_number() over (partition by n.company_id,n.recipient_user_id,n.event_group
                         order by n.occurred_at desc,n.id desc) as position
    from inserted_notifications n
    join public.partner_notification_preferences p
      on p.company_id=n.company_id and p.user_id=n.recipient_user_id and p.event_group=n.event_group
    where n.event_group in ('products','documents','commercial') and not n.mandatory and n.severity<>'critical'
      and n.expires_at>statement_timestamp() and n.archived_at is null and n.dismissed_at is null
      and (p.limit_daily or not p.in_app_enabled or p.delivery_mode='off')
  ), admitted as (
    update public.partner_notification_preferences p set last_limited_at=statement_timestamp()
    from candidates c
    where c.position=1 and p.company_id=c.company_id and p.user_id=c.recipient_user_id and p.event_group=c.event_group
      and p.in_app_enabled and p.delivery_mode<>'off' and p.limit_daily
      and (p.last_limited_at is null or p.last_limited_at <= statement_timestamp()-interval '24 hours')
    returning c.id
  )
  update public.partner_notifications n
    set archived_at=statement_timestamp(),archive_reason='preference_suppression'
  from candidates c where n.id=c.id and not exists(select 1 from admitted a where a.id=c.id);
  return null;
end $$;

revoke all on function public.enforce_partner_notification_frequency() from public,anon,authenticated;
create trigger enforce_partner_notification_frequency after insert on public.partner_notifications
  referencing new table as inserted_notifications for each statement
  execute function public.enforce_partner_notification_frequency();

revoke all on function public.list_partner_notifications_v2(uuid,text,boolean,timestamptz,uuid,integer),
  public.update_partner_notification_selection(uuid,uuid[],text),
  public.get_partner_notification_preferences_v2(uuid),
  public.set_partner_notification_choice(uuid,text,text,boolean) from public,anon;
grant execute on function public.list_partner_notifications_v2(uuid,text,boolean,timestamptz,uuid,integer),
  public.update_partner_notification_selection(uuid,uuid[],text),
  public.get_partner_notification_preferences_v2(uuid),
  public.set_partner_notification_choice(uuid,text,text,boolean) to authenticated;

commit;
