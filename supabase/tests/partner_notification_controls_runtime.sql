-- Run only against an isolated local database. No delivery worker is invoked.
begin;

do $$
declare
  actor uuid := 'aa955000-0000-4000-8000-000000000001';
  other_user uuid := 'aa955000-0000-4000-8000-000000000002';
  company uuid := 'ba955000-0000-4000-8000-000000000001';
  source_id uuid := gen_random_uuid();
  row_id uuid;
begin
  foreach row_id in array array[actor,other_user] loop
    insert into auth.users(id,aud,role,email,created_at,updated_at)
      values (row_id,'authenticated','authenticated',row_id::text||'@example.test',now(),now());
    insert into public.user_profiles(id,email,full_name,status,user_type)
      values (row_id,row_id::text||'@example.test','Notifications QA','active','external');
  end loop;
  insert into public.partner_companies(id,external_1c_id,display_name,status)
    values (company,'NOTIFY-CONTROLS-QA','Notifications QA','active');
  insert into public.company_memberships(user_id,company_id,role_id,status,approved_at)
    select actor,company,id,'active',now() from public.roles where code='partner_owner';

  insert into public.partner_notification_events(
    id,company_id,event_code,event_group,domain,entity_type,entity_id,source_table,source_version,occurred_at,fingerprint
  ) values (source_id,company,'campaign_started','commercial','campaigns','campaign',gen_random_uuid(),
    'qa','1',now(),repeat('9',64));
  perform set_config('qa.notification_event',source_id::text,true);
end $$;

create function pg_temp.seed_notifications(first_number integer,last_number integer) returns void language sql as $$
  insert into public.partner_notifications(
    id,company_id,recipient_user_id,event_code,event_group,domain,severity,mandatory,title,message,
    action_label,action_url,entity_type,entity_id,occurred_at,deduplication_key,source_event_id,expires_at,retention_until
  )
  select ('ca955000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,
    'ba955000-0000-4000-8000-000000000001',
    case when i=5 then 'aa955000-0000-4000-8000-000000000002'::uuid else 'aa955000-0000-4000-8000-000000000001'::uuid end,
    'campaign_started','commercial','campaigns',case when i=6 then 'critical' else 'information' end,i in (3,10),
    'QA','Test message','Open','/cabinet/offers','campaign',gen_random_uuid(),
    now()-i*interval '1 minute','notification_test_'||i,current_setting('qa.notification_event')::uuid,
    case when i=4 then now()-interval '1 minute' else now()+interval '1 day' end,now()+interval '2 days'
  from generate_series(first_number,last_number) i
  on conflict (recipient_user_id,deduplication_key) do nothing;
$$;
select pg_temp.seed_notifications(1,6);

select set_config('request.jwt.claim.sub','aa955000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);
set local role authenticated;

do $$
declare
  company uuid := 'ba955000-0000-4000-8000-000000000001';
  ids uuid[];
  state jsonb;
begin
  if has_function_privilege('anon','public.update_partner_notification_selection(uuid,uuid[],text)','EXECUTE')
    or has_function_privilege('anon','public.list_partner_notifications_v2(uuid,text,boolean,timestamptz,uuid,integer)','EXECUTE')
    or has_function_privilege('authenticated','public.enforce_partner_notification_frequency()','EXECUTE')
  then raise exception 'Unexpected grants'; end if;
  begin
    perform public.list_partner_notifications_v2(gen_random_uuid());
    raise exception 'Cross-company read was allowed';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.set_partner_notification_choice(company,'finance','in_app',false);
    raise exception 'Mandatory category disabled';
  exception when invalid_parameter_value then null;
  end;
  select array_agg(('ca955000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid order by i)
    into ids from generate_series(1,6) i;
  state:=public.list_partner_notifications_v2(company,'commercial',false,null,null,1);
  if state->>'unreadCount'<>'4' or jsonb_array_length(state->'items')<>1
    or state#>>'{nextCursor,id}'<>ids[1]::text then raise exception 'Pagination mismatch %',state; end if;
  state:=public.update_partner_notification_selection(company,array[ids[1],ids[1],ids[4],ids[5]],'read');
  if state->>'unreadCount'<>'3' or jsonb_array_length(state->'ids')<>1 then raise exception 'Read failed %',state; end if;
  state:=public.list_partner_notifications_v2(company,'commercial',true);
  if state#>>'{items,0,id}'<>ids[1]::text or jsonb_array_length(state->'items')<>1
    then raise exception 'Read filter failed %',state; end if;
  state:=public.update_partner_notification_selection(company,ids,'hide');
  if state->>'unreadCount'<>'2' or jsonb_array_length(state->'ids')<>2 then raise exception 'Hide failed %',state; end if;
  if public.update_partner_notification_selection(company,ids,'hide')->'ids'<>'[]'::jsonb
    or jsonb_array_length(public.list_partner_notifications_v2(company)->'items')<>2
    then raise exception 'Hide replay failed'; end if;
  if public.mark_all_partner_notifications_read_v2(company)->>'affectedCount'<>'2'
    or public.mark_all_partner_notifications_read_v2(company)->>'affectedCount'<>'0'
    then raise exception 'Mark all not idempotent'; end if;

  perform public.set_partner_notification_choice(company,'commercial','limit_daily',true);
  perform public.set_partner_notification_choice(company,'commercial','related_product',false);
  perform public.set_partner_notification_choice(company,'commercial','related_product',false);
  state:=public.get_partner_notification_preferences_v2(company)->0;
  if state->'disabledOpportunities'<>'["related_product"]'::jsonb or state->>'limitDaily'<>'true'
    or state->>'inAppEnabled'<>'true' or state->>'emailEnabled'<>'false' then raise exception 'Preference collision %',state; end if;
end $$;

reset role;
select pg_temp.seed_notifications(7,8);
select pg_temp.seed_notifications(9,10);
select pg_temp.seed_notifications(7,10);

do $$
declare
  company uuid := 'ba955000-0000-4000-8000-000000000001';
begin
  if (select count(*) from public.partner_notifications where company_id=company)<>10
    or (select count(*) from public.partner_notifications where company_id=company
      and archive_reason='preference_suppression' and not mandatory)<>2
    or public.get_partner_notification_summary(company)->>'unreadCount'<>'2'
    then raise exception 'Batched cooldown, retry or mandatory delivery failed'; end if;
  perform public.set_partner_notification_choice(company,'commercial','in_app',false);
  perform pg_temp.seed_notifications(11,11);
  if public.list_partner_notifications_v2(company)->>'unreadCount'<>'2'
    or public.get_partner_notification_preferences_v2(company)#>'{0,disabledOpportunities}'<>'["related_product"]'::jsonb
    then raise exception 'Opt-out changed other preferences or was ignored'; end if;
  perform public.set_partner_notification_choice(company,'commercial','in_app',true);
  update public.partner_notification_preferences set last_limited_at=now()-interval '25 hours'
    where company_id=company and user_id=auth.uid() and event_group='commercial';
  perform pg_temp.seed_notifications(12,12);
  if public.list_partner_notifications_v2(company)->>'unreadCount'<>'3' then raise exception 'Cooldown did not expire'; end if;
end $$;

rollback;
